import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { periods, resolveRange } from "../src/custom-reports.js";
import { openDb } from "../src/db.js";

const TOKEN = "test-token-0123456789abcdef";
let call: (m: string, u: string, p?: unknown) => Promise<{ status: number; body: any }>;
let db: ReturnType<typeof openDb>;
let checking: number;
let card: number;
let hidden: number;
const cat = (name: string) => (db.prepare("SELECT id FROM categories WHERE name = ?").get(name) as { id: number }).id;
const tx = (account: number, date: string, amount: number, category: string | null, payee = "Shop") =>
  call("POST", "/transactions", { account_id: account, date, payee, splits: [{ amount, category_id: category ? cat(category) : null }] });
const run = async (def: object) => {
  const r = await call("POST", "/reports/custom", def);
  expect(r.status).toBe(200);
  return r.body;
};
const custom = (from: string, to: string) => ({ preset: "custom", from, to });

beforeEach(async () => {
  db = openDb(":memory:");
  const app = buildApp(db, { token: TOKEN, corsOrigins: [] });
  call = async (method, url, payload) => {
    const r = await app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${TOKEN}` } });
    return { status: r.statusCode, body: r.body ? r.json() : null };
  };
  checking = (await call("POST", "/accounts", { name: "Checking", kind: "bank" })).body.id;
  card = (await call("POST", "/accounts", { name: "Card", kind: "credit" })).body.id;
  hidden = (await call("POST", "/accounts", { name: "Old", kind: "bank" })).body.id;
  await call("PATCH", `/accounts/${hidden}`, { active: false });

  await tx(checking, "2026-01-15", 2000000, "Salary", "Employer");
  await tx(checking, "2026-01-20", -30000, "Groceries");
  await tx(card, "2026-02-03", -12000, "Groceries", "Market");
  await tx(card, "2026-02-10", -5000, "Restaurants", "Market");
  await tx(card, "2026-03-01", -700, null, "Bank");
  await tx(hidden, "2026-02-11", -99900, "Groceries");
  await tx(checking, "2025-12-31", -11100, "Groceries"); // before the range
  // A card payment is a transfer: it never counts.
  await call("POST", "/transactions", { account_id: checking, date: "2026-02-20", splits: [{ amount: -17000, transfer_account_id: card }] });
});

describe("custom reports", () => {
  it("summarizes categories per month, in income / expense / uncategorized sections, without transfers or hidden accounts", async () => {
    const r = await run({ kind: "summary", interval: "month", range: custom("2026-01-10", "2026-03-31") });
    expect(r.columns.map((c: any) => [c.key, c.from, c.to])).toEqual([
      ["2026-01", "2026-01-10", "2026-01-31"],
      ["2026-02", "2026-02-01", "2026-02-28"],
      ["2026-03", "2026-03-01", "2026-03-31"],
    ]);
    const [income, expense, none] = r.sections;
    expect(income).toMatchObject({ key: "income", rows: [{ name: "Salary", values: [2000000, 0, 0], total: 2000000 }], total: 2000000 });
    expect(expense.key).toBe("expense");
    expect(expense.rows.map((x: any) => [x.name, x.values])).toEqual([
      ["Food & Dining:Groceries", [30000, 12000, 0]],
      ["Food & Dining:Restaurants", [0, 5000, 0]],
    ]);
    expect(expense.totals).toEqual([30000, 17000, 0]);
    expect(none).toMatchObject({ key: "uncategorized", rows: [{ id: null, values: [0, 0, -700] }] });
    expect(r.net).toEqual({ values: [1970000, -17000, -700], total: 1952300 });

    // Hidden accounts on request; accounts left out; sorted by amount.
    const all = await run({ kind: "summary", range: custom("2026-01-10", "2026-03-31"), include_hidden: true, sort: "amount" });
    expect(all.columns).toHaveLength(1);
    expect(all.sections[1].rows.map((x: any) => [x.name, x.total])).toEqual([
      ["Food & Dining:Groceries", 141900],
      ["Food & Dining:Restaurants", 5000],
    ]);
    const noCard = await run({ kind: "summary", range: custom("2026-01-10", "2026-03-31"), exclude_accounts: [card] });
    expect(noCard.sections.map((s: any) => [s.key, s.total])).toEqual([
      ["income", 2000000],
      ["expense", 30000],
    ]);
  });

  it("groups by payee, and filters by categories (0 = no category) and payees", async () => {
    const byPayee = await run({ kind: "summary", group_by: "payee", range: custom("2026-01-01", "2026-12-31") });
    expect(byPayee.sections[1].rows.map((x: any) => [x.name, x.total])).toEqual([
      ["Market", 17000],
      ["Shop", 30000],
    ]);
    const only = await run({ kind: "summary", range: custom("2026-01-01", "2026-12-31"), categories: { mode: "include", ids: [cat("Restaurants"), 0] } });
    expect(only.sections.map((s: any) => [s.key, s.total])).toEqual([
      ["expense", 5000],
      ["uncategorized", -700],
    ]);
    const without = await run({ kind: "summary", range: custom("2026-01-01", "2026-12-31"), categories: { mode: "exclude", ids: [cat("Salary"), 0] } });
    expect(without.sections.map((s: any) => [s.key, s.total])).toEqual([["expense", 47000]]);
    const market = (db.prepare("SELECT id FROM payees WHERE name = 'Market'").get() as { id: number }).id;
    const payees = await run({ kind: "summary", range: custom("2026-01-01", "2026-12-31"), payees: [market] });
    expect(payees.net.total).toBe(-17000);
  });

  it("leaves out transfers however they are stored, and rows that net to zero", async () => {
    const base = await run({ kind: "summary", range: custom("2026-01-01", "2026-12-31") });
    // A transfer split with no category, as older imports may have it.
    const t = (await call("POST", "/transactions", { account_id: checking, date: "2026-04-01", splits: [{ amount: -100, category_id: cat("Groceries") }] })).body;
    db.prepare("UPDATE splits SET category_id = NULL, transfer_account_id = ? WHERE transaction_id = ?").run(card, t.id);
    // A split in a transfer-type category (e.g. a Quicken investment action) without a transfer account.
    await tx(checking, "2026-04-02", -200, "Transfer");
    // A purchase and its refund in the same category.
    await tx(checking, "2026-04-03", -5000, "Coffee Shops");
    await tx(checking, "2026-04-04", 5000, "Coffee Shops");
    const after = await run({ kind: "summary", range: custom("2026-01-01", "2026-12-31") });
    expect(after.net).toEqual(base.net);
    expect(after.sections.flatMap((s: any) => s.rows.map((r: any) => r.name))).toEqual(base.sections.flatMap((s: any) => s.rows.map((r: any) => r.name)));
  });

  it("compares two periods", async () => {
    const r = await run({ kind: "comparison", range: custom("2026-01-01", "2026-01-31"), range2: custom("2026-02-01", "2026-02-28") });
    expect(r.columns.map((c: any) => c.key)).toEqual(["a", "b"]);
    expect(r.sections[1].rows.map((x: any) => [x.name, x.values])).toEqual([
      ["Food & Dining:Groceries", [30000, 12000]],
      ["Food & Dining:Restaurants", [0, 5000]],
    ]);
    expect((await call("POST", "/reports/custom", { kind: "comparison", range: custom("2026-01-01", "2026-01-31") })).status).toBe(400);
  });

  it("lists transactions grouped by category, account, or not at all", async () => {
    const r = await run({ kind: "transactions", range: custom("2026-01-01", "2026-12-31") });
    expect(r.count).toBe(5);
    expect(r.groups.map((g: any) => [g.name, g.lines.length, g.total])).toEqual([
      ["", 1, -700],
      ["Food & Dining:Groceries", 2, -42000],
      ["Food & Dining:Restaurants", 1, -5000],
      ["Salary", 1, 2000000],
    ]);
    expect(r.groups[1].lines[0]).toMatchObject({ date: "2026-01-20", account: "Checking", payee: "Shop", category: "Food & Dining:Groceries", amount: -30000 });
    const byAccount = await run({ kind: "transactions", sort: "account", range: custom("2026-01-01", "2026-12-31") });
    expect(byAccount.groups.map((g: any) => [g.name, g.total])).toEqual([
      ["Card", -17700],
      ["Checking", 1970000],
    ]);
    const byAmount = await run({ kind: "transactions", sort: "amount", range: custom("2026-01-01", "2026-12-31") });
    expect(byAmount.groups).toHaveLength(1);
    expect(byAmount.groups[0].lines.map((l: any) => l.amount)).toEqual([-30000, -12000, -5000, -700, 2000000]);
  });

  it("resolves date presets and splits ranges into clipped periods", () => {
    const now = "2027-05-14";
    const r = (preset: string) => resolveRange(db, { preset } as any, now);
    expect(r("this_month")).toEqual({ from: "2027-05-01", to: "2027-05-31" });
    expect(r("last_month")).toEqual({ from: "2027-04-01", to: "2027-04-30" });
    expect(r("this_quarter")).toEqual({ from: "2027-04-01", to: "2027-06-30" });
    expect(r("last_quarter")).toEqual({ from: "2027-01-01", to: "2027-03-31" });
    expect(r("ytd")).toEqual({ from: "2027-01-01", to: now });
    expect(r("last_year")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(r("last_12_months")).toEqual({ from: "2026-06-01", to: "2027-05-31" });
    expect(r("all")).toEqual({ from: "2025-12-31", to: now });
    expect(resolveRange(db, { preset: "last_quarter" }, "2027-02-10")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
    expect(resolveRange(db, { preset: "last_month" }, "2027-01-10")).toEqual({ from: "2026-12-01", to: "2026-12-31" });

    expect(periods({ from: "2025-11-15", to: "2027-02-01" }, "year").map((c) => [c.key, c.from, c.to])).toEqual([
      ["2025", "2025-11-15", "2025-12-31"],
      ["2026", "2026-01-01", "2026-12-31"],
      ["2027", "2027-01-01", "2027-02-01"],
    ]);
    expect(periods({ from: "2026-02-15", to: "2026-07-01" }, "quarter").map((c) => [c.key, c.from, c.to])).toEqual([
      ["2026-Q1", "2026-02-15", "2026-03-31"],
      ["2026-Q2", "2026-04-01", "2026-06-30"],
      ["2026-Q3", "2026-07-01", "2026-07-01"],
    ]);
  });

  it("saves, renames, lists and deletes report definitions", async () => {
    const def = { kind: "summary", interval: "year", range: { preset: "all" }, exclude_accounts: [card] };
    const made = await call("POST", "/saved-reports", { name: "By year", definition: def });
    expect(made.status).toBe(201);
    expect(made.body.definition).toMatchObject({ ...def, group_by: "category", include_hidden: false, categories: null, sort: "name" });
    const id = made.body.id;
    expect((await call("PUT", `/saved-reports/${id}`, { name: "Yearly", definition: { ...def, interval: "month" } })).body).toMatchObject({
      name: "Yearly",
      definition: { interval: "month" },
    });
    expect((await call("GET", "/saved-reports")).body.reports.map((r: any) => r.name)).toEqual(["Yearly"]);
    expect((await call("POST", "/saved-reports", { name: "Bad", definition: { kind: "summary", range: { preset: "custom" } } })).status).toBe(400);
    expect((await call("DELETE", `/saved-reports/${id}`)).status).toBe(204);
    expect((await call("GET", `/saved-reports/${id}`)).status).toBe(404);
  });
});
