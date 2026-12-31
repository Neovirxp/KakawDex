import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { openDb, today } from "../src/db.js";

const TOKEN = "test-token-0123456789abcdef";
const auth = { authorization: `Bearer ${TOKEN}` };

function setup() {
  const db = openDb(":memory:");
  const app = buildApp(db, { token: TOKEN, corsOrigins: [] });
  const call = async (method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as any, url, payload: payload as any, headers: auth });
    return { status: res.statusCode, body: res.body ? res.json() : null };
  };
  const cat = (path: string) => db.prepare("SELECT id FROM categories WHERE name = ?").get(path.split(":").pop()) as { id: number };
  return { db, app, call, cat };
}

type Ctx = ReturnType<typeof setup>;
let ctx: Ctx;
let checking: number;
let savings: number;
let card: number;

async function balances() {
  const { body } = await ctx.call("GET", "/accounts");
  return Object.fromEntries(body.accounts.map((a: any) => [a.name, a.balance]));
}

beforeEach(async () => {
  ctx = setup();
  checking = (await ctx.call("POST", "/accounts", { name: "Checking", kind: "bank", opening_balance: 100_000 })).body.id;
  savings = (await ctx.call("POST", "/accounts", { name: "Savings", kind: "bank" })).body.id;
  card = (await ctx.call("POST", "/accounts", { name: "Card", kind: "credit" })).body.id;
});

describe("cors", () => {
  it("lets an allowed browser origin preflight every write method", async () => {
    const db = openDb(":memory:");
    const app = buildApp(db, { token: TOKEN, corsOrigins: ["http://localhost:8099"] });
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const res = await app.inject({
        method: "OPTIONS",
        url: "/transactions/1",
        headers: { origin: "http://localhost:8099", "access-control-request-method": method, "access-control-request-headers": "authorization,content-type" },
      });
      expect(res.statusCode).toBe(204);
      expect(String(res.headers["access-control-allow-methods"])).toContain(method);
    }
    const other = await app.inject({ method: "OPTIONS", url: "/accounts", headers: { origin: "http://evil.example", "access-control-request-method": "GET" } });
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("auth", () => {
  it("rejects requests without the token and leaves /health open", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/accounts" })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: "GET", url: "/accounts", headers: { authorization: "Bearer wrong" } })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
  });
});

describe("transactions", () => {
  it("records an expense and updates the balance", async () => {
    const r = await ctx.call("POST", "/transactions", {
      account_id: checking, date: "2026-01-10", payee: "Grocery Store",
      splits: [{ amount: -25_050, category_id: ctx.cat("Groceries").id }],
    });
    expect(r.status).toBe(201);
    expect(r.body.splits[0].category).toBe("Food & Dining:Groceries");
    expect((await balances()).Checking).toBe(100_000 - 25_050);
  });

  it("suggests the last category used with a payee", async () => {
    const groceries = ctx.cat("Groceries").id;
    await ctx.call("POST", "/transactions", { account_id: checking, date: "2026-01-01", payee: "Corner Shop", splits: [{ amount: -100, category_id: ctx.cat("Restaurants").id }] });
    await ctx.call("POST", "/transactions", { account_id: checking, date: "2026-01-09", payee: "corner shop", splits: [{ amount: -900, category_id: groceries }] });
    const { body } = await ctx.call("GET", "/payees?q=corner");
    expect(body.payees).toHaveLength(1); // matched case-insensitively, not duplicated
    expect(body.payees[0]).toMatchObject({ name: "Corner Shop", last_category_id: groceries, last_category: "Food & Dining:Groceries", last_amount: -900 });
  });

  it("validates input", async () => {
    const r = await ctx.call("POST", "/transactions", { account_id: checking, date: "10/01/2026", splits: [] });
    expect(r.status).toBe(400);
    const bad = await ctx.call("POST", "/transactions", { account_id: 999, date: "2026-01-10", splits: [{ amount: 1 }] });
    expect(bad.status).toBe(400);
  });

  it("is idempotent on client_id (offline retries do not duplicate)", async () => {
    const body = { account_id: checking, date: "2026-01-10", client_id: "phone-abc-123", splits: [{ amount: -1_000 }] };
    const first = await ctx.call("POST", "/transactions", body);
    const second = await ctx.call("POST", "/transactions", body);
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.id).toBe(first.body.id);
    expect((await balances()).Checking).toBe(99_000);
  });

  it("excludes future-dated transactions from today's balance", async () => {
    await ctx.call("POST", "/transactions", { account_id: checking, date: "2999-12-31", splits: [{ amount: -50_000 }] });
    const { body } = await ctx.call("GET", "/accounts");
    const acc = body.accounts.find((a: any) => a.name === "Checking");
    expect(acc.balance).toBe(100_000);
    expect(acc.future_amount).toBe(-50_000);
  });

  it("returns a running balance in an account register", async () => {
    await ctx.call("POST", "/transactions", { account_id: savings, date: "2026-02-01", splits: [{ amount: 10_000 }] });
    await ctx.call("POST", "/transactions", { account_id: savings, date: "2026-03-01", splits: [{ amount: -4_000 }] });
    await ctx.call("POST", "/transactions", { account_id: savings, date: "2026-01-01", splits: [{ amount: 1_000 }] });
    const { body } = await ctx.call("GET", `/transactions?account_id=${savings}`);
    expect(body.items.map((t: any) => [t.date, t.running_balance])).toEqual([
      ["2026-03-01", 7_000], ["2026-02-01", 11_000], ["2026-01-01", 1_000],
    ]);
  });

  it("paginates with a cursor", async () => {
    for (let i = 1; i <= 5; i++) {
      await ctx.call("POST", "/transactions", { account_id: savings, date: `2026-01-0${i}`, splits: [{ amount: i }] });
    }
    const p1 = await ctx.call("GET", `/transactions?account_id=${savings}&limit=2`);
    const p2 = await ctx.call("GET", `/transactions?account_id=${savings}&limit=2&cursor=${p1.body.next_cursor}`);
    expect(p1.body.items.map((t: any) => t.amount)).toEqual([5, 4]);
    expect(p2.body.items.map((t: any) => t.amount)).toEqual([3, 2]);
  });
});

describe("transfers", () => {
  it("creates the mirror side, edits it in place and removes it on delete", async () => {
    const r = await ctx.call("POST", "/transactions", {
      account_id: checking, date: "2026-01-15", splits: [{ amount: -30_000, transfer_account_id: savings }],
    });
    expect(r.status).toBe(201);
    expect(await balances()).toMatchObject({ Checking: 70_000, Savings: 30_000 });
    const mirrorId = r.body.splits[0].linked_transaction_id;
    const mirror = (await ctx.call("GET", `/transactions/${mirrorId}`)).body;
    expect(mirror.account_name).toBe("Savings");
    expect(mirror.splits[0].transfer_account_name).toBe("Checking");

    await ctx.call("PUT", `/transactions/${r.body.id}`, {
      account_id: checking, date: "2026-01-15", splits: [{ amount: -40_000, transfer_account_id: savings }],
    });
    expect(await balances()).toMatchObject({ Checking: 60_000, Savings: 40_000 });
    // the mirror is replaced, not duplicated
    expect((ctx.db.prepare("SELECT count(*) AS n FROM transactions WHERE account_id = ?").get(savings) as any).n).toBe(1);

    await ctx.call("DELETE", `/transactions/${r.body.id}`);
    expect(await balances()).toMatchObject({ Checking: 100_000, Savings: 0 });
  });

  it("keeps a split transaction consistent when its transfer side is deleted", async () => {
    const r = await ctx.call("POST", "/transactions", {
      account_id: card, date: "2026-01-20", payee: "Store",
      splits: [
        { amount: -8_000, category_id: ctx.cat("Clothing").id },
        { amount: -2_000, transfer_account_id: checking, memo: "paid part from checking" },
      ],
    });
    expect(r.body.amount).toBe(-10_000);
    expect(await balances()).toMatchObject({ Card: -10_000, Checking: 102_000 });
    await ctx.call("DELETE", `/transactions/${r.body.splits[1].linked_transaction_id}`);
    const after = (await ctx.call("GET", `/transactions/${r.body.id}`)).body;
    expect(after.amount).toBe(-8_000);
    expect(after.splits).toHaveLength(1);
    expect(await balances()).toMatchObject({ Card: -8_000, Checking: 100_000 });
  });

  it("rejects a transfer to the same account", async () => {
    const r = await ctx.call("POST", "/transactions", {
      account_id: checking, date: "2026-01-15", splits: [{ amount: -1, transfer_account_id: checking }],
    });
    expect(r.status).toBe(400);
  });
});

describe("reports", () => {
  beforeEach(async () => {
    const post = (b: any) => ctx.call("POST", "/transactions", b);
    await post({ account_id: checking, date: "2026-01-05", splits: [{ amount: 500_000, category_id: ctx.cat("Salary").id }] });
    await post({ account_id: checking, date: "2026-01-06", splits: [{ amount: -20_000, category_id: ctx.cat("Groceries").id }] });
    await post({ account_id: card, date: "2026-01-07", splits: [{ amount: -15_000, category_id: ctx.cat("Restaurants").id }] });
    await post({ account_id: checking, date: "2026-02-03", splits: [{ amount: -5_000, category_id: ctx.cat("Fuel").id }] });
    await post({ account_id: checking, date: "2026-01-20", splits: [{ amount: -15_000, transfer_account_id: card }] });
  });

  it("rolls spending up to top-level categories and ignores transfers", async () => {
    const { body } = await ctx.call("GET", "/reports/spending?from=2026-01-01&to=2026-02-28");
    expect(body.items).toEqual([
      expect.objectContaining({ category: "Food & Dining", total: 35_000 }),
      expect.objectContaining({ category: "Auto & Transport", total: 5_000 }),
    ]);
    expect(body.total).toBe(40_000);
    const leaf = await ctx.call("GET", "/reports/spending?from=2026-01-01&to=2026-02-28&level=leaf");
    expect(leaf.body.items.map((i: any) => i.category)).toContain("Food & Dining:Groceries");
  });

  it("reports the category share of a split when filtering by category", async () => {
    const food = ctx.cat("Food & Dining").id;
    await ctx.call("POST", "/transactions", { account_id: checking, date: "2026-02-01", splits: [
      { amount: -700, category_id: ctx.cat("Groceries").id },
      { amount: -300, category_id: ctx.cat("Fast Food").id },
      { amount: -50, category_id: ctx.cat("Fuel").id },
    ] });
    const { body } = await ctx.call("GET", `/transactions?category_id=${food}&from=2026-02-01&to=2026-02-28`);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ amount: -1_050, category_amount: -1_000 });
  });

  it("sorts by date, amount or payee and pages through every order without gaps", async () => {
    const acct = (await ctx.call("POST", "/accounts", { name: "Sorted", kind: "cash" })).body.id;
    const rows = [
      ["2026-03-01", -500, "Bravo"], ["2026-03-01", 900, "alpha"], ["2026-03-02", -50, null],
      ["2026-02-15", -500, "Charlie"], ["2026-03-05", 100, "Alpha"], ["2026-01-20", -7_000, "bravo"],
    ] as const;
    for (const [date, amount, payee] of rows) await ctx.call("POST", "/transactions", { account_id: acct, date, payee, splits: [{ amount }] });
    const all = async (sort: string) => {
      const out: any[] = [];
      let cursor: string | undefined;
      do {
        const { body } = await ctx.call("GET", `/transactions?account_id=${acct}&limit=2&sort=${sort}${cursor ? `&cursor=${cursor}` : ""}`);
        out.push(...body.items);
        cursor = body.next_cursor ?? undefined;
      } while (cursor);
      return out;
    };
    const dates = (await all("date_desc")).map((r) => r.date);
    expect(dates).toEqual(["2026-03-05", "2026-03-02", "2026-03-01", "2026-03-01", "2026-02-15", "2026-01-20"]);
    expect((await all("date_asc")).map((r) => r.date)).toEqual([...dates].reverse());
    expect((await all("amount_desc")).map((r) => r.amount)).toEqual([900, 100, -50, -500, -500, -7_000]);
    expect((await all("amount_asc")).map((r) => r.amount)).toEqual([-7_000, -500, -500, -50, 100, 900]);
    const payees = (await all("payee_asc")).map((r) => r.payee ?? "");
    expect(payees.slice(0, 5).map((p) => p.toLowerCase())).toEqual(["alpha", "alpha", "bravo", "bravo", "charlie"]);
    expect(payees[5]).toBe(""); // no payee goes last
    // each order returns every transaction exactly once
    for (const sort of ["date_desc", "date_asc", "amount_desc", "amount_asc", "payee_asc"]) {
      expect(new Set((await all(sort)).map((r) => r.id)).size).toBe(6);
    }
    // a date cursor is rejected under an offset order
    expect((await ctx.call("GET", `/transactions?account_id=${acct}&sort=amount_asc&cursor=2026-03-01_5`)).status).toBe(400);
  });

  it("totals spending by payee", async () => {
    await ctx.call("POST", "/transactions", { account_id: checking, date: "2026-01-08", payee: "Market", splits: [{ amount: -1_000, category_id: ctx.cat("Groceries").id }] });
    await ctx.call("POST", "/transactions", { account_id: card, date: "2026-01-09", payee: "market", splits: [{ amount: -500, category_id: ctx.cat("Groceries").id }] });
    const { body } = await ctx.call("GET", "/reports/payees?from=2026-01-01&to=2026-01-31");
    const market = body.items.find((i: any) => i.payee === "Market");
    expect(market).toMatchObject({ total: 1_500, transaction_count: 2 });
    expect(body.total).toBe(36_500); // 35,000 without payee + 1,500 at Market; the transfer is excluded
    const txs = await ctx.call("GET", `/transactions?payee_id=${market.payee_id}&from=2026-01-01&to=2026-01-31`);
    expect(txs.body.items.map((t: any) => t.amount).sort()).toEqual([-1_000, -500]);
  });

  it("reports monthly cash flow without counting transfers", async () => {
    const { body } = await ctx.call("GET", "/reports/cashflow?from=2026-01-01&to=2026-02-28");
    expect(body.months).toEqual([
      { month: "2026-01", income: 500_000, expenses: 35_000, net: 465_000, uncategorized: 0 },
      { month: "2026-02", income: 0, expenses: 5_000, net: -5_000, uncategorized: 0 },
    ]);
  });

  it("tracks net worth at month end with liabilities negative", async () => {
    const { body } = await ctx.call("GET", "/reports/net-worth?from=2025-12-01&to=2026-02-28");
    // opening balances are dated today, so they fall outside this range
    expect(body.points.map((p: any) => p.net_worth)).toEqual([0, 465_000, 460_000]);
    const jan = body.points[1];
    expect(jan.liabilities).toBe(0); // card charge paid off by the transfer
    expect(jan.assets).toBe(465_000);
  });

  it("gives each account's month-end balances, and they add up to net worth", async () => {
    const all = (await ctx.call("GET", "/reports/balances?from=2025-12-01&to=2026-02-28")).body;
    expect(all.months).toEqual(["2025-12", "2026-01", "2026-02"]);
    const sum = all.months.map((_: string, i: number) => all.accounts.reduce((s: number, a: any) => s + a.balances[i], 0));
    const nw = (await ctx.call("GET", "/reports/net-worth?from=2025-12-01&to=2026-02-28")).body.points.map((p: any) => p.net_worth);
    expect(sum).toEqual(nw);
    const one = (await ctx.call("GET", `/reports/balances?from=2025-12-01&to=2026-02-28&account_id=${checking}`)).body;
    expect(one.accounts).toHaveLength(1);
    expect(one.accounts[0]).toMatchObject({ id: checking, name: "Checking" });
    expect(one.accounts[0].balances).toEqual(all.accounts.find((a: any) => a.id === checking).balances);
    // A hidden account is still there when asked for by id.
    await ctx.call("PATCH", `/accounts/${card}`, { active: false });
    expect((await ctx.call("GET", `/reports/balances?from=2026-01-01&to=2026-01-31&account_id=${card}`)).body.accounts).toHaveLength(1);
    expect((await ctx.call("GET", "/reports/balances?from=2026-01-01&to=2026-01-31")).body.accounts.map((a: any) => a.id)).not.toContain(card);
  });

  it("leaves hidden accounts out of net worth unless asked", async () => {
    await ctx.call("PATCH", `/accounts/${card}`, { active: false });
    const visible = (await ctx.call("GET", "/reports/net-worth?from=2026-01-01&to=2026-01-31")).body.points[0];
    const all = (await ctx.call("GET", "/reports/net-worth?from=2026-01-01&to=2026-01-31&include_hidden=true")).body.points[0];
    expect(visible.net_worth).toBe(465_000); // checking only; card is hidden (balance 0 here)
    expect(all.net_worth).toBe(465_000);
    await ctx.call("POST", "/transactions", { account_id: card, date: "2026-01-25", splits: [{ amount: -7_000 }] });
    const v2 = (await ctx.call("GET", "/reports/net-worth?from=2026-01-01&to=2026-01-31")).body.points[0];
    const a2 = (await ctx.call("GET", "/reports/net-worth?from=2026-01-01&to=2026-01-31&include_hidden=true")).body.points[0];
    expect(v2.net_worth).toBe(465_000);
    expect(a2.net_worth).toBe(458_000);
  });
});

it("today() is a YYYY-MM-DD local date", () => {
  expect(today(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
});
