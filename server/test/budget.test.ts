import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { budgetMonth } from "../src/budget.js";
import { openDb } from "../src/db.js";

const TOKEN = "test-token-0123456789abcdef";
let call: (m: string, u: string, p?: unknown) => Promise<{ status: number; body: any }>;
let db: ReturnType<typeof openDb>;
let checking: number;
let savings: number;
const cat = (name: string) => (db.prepare("SELECT id FROM categories WHERE name = ?").get(name) as { id: number }).id;
const spend = (date: string, amount: number, category: string) =>
  call("POST", "/transactions", { account_id: checking, date, payee: "X", splits: [{ amount, category_id: cat(category) }] });

beforeEach(async () => {
  db = openDb(":memory:");
  const app = buildApp(db, { token: TOKEN, corsOrigins: [] });
  call = async (method, url, payload) => {
    const r = await app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${TOKEN}` } });
    return { status: r.statusCode, body: r.body ? r.json() : null };
  };
  checking = (await call("POST", "/accounts", { name: "Checking", kind: "bank" })).body.id;
  savings = (await call("POST", "/accounts", { name: "Savings", kind: "bank" })).body.id;
});

describe("budget", () => {
  it("rolls subcategory spending into the nearest budgeted parent, without double counting", async () => {
    const food = cat("Food & Dining");
    const rest = db.prepare("SELECT id FROM categories WHERE parent_id = ? AND name = 'Restaurants'").get(food) as { id: number };
    expect(rest).toBeTruthy();
    await call("PUT", `/budgets/${food}`, { amount: 500000 });
    await spend("2027-01-03", -100000, "Groceries");
    await spend("2027-01-10", -30000, "Restaurants");
    await spend("2026-12-31", -99999, "Groceries"); // other month
    let b = budgetMonth(db, "2027-01", "2027-01-15");
    expect(b.items).toHaveLength(1);
    expect(b.items[0]).toMatchObject({ category_id: food, budget: 500000, actual: 130000, remaining: 370000 });
    expect(b.day).toBe(15);
    expect(b.days_in_month).toBe(31);

    // Giving Restaurants its own budget takes its spending out of Food's.
    await call("PUT", `/budgets/${rest.id}`, { amount: 20000 });
    b = budgetMonth(db, "2027-01", "2027-01-15");
    const by = Object.fromEntries(b.items.map((i) => [i.category_id, i]));
    expect(by[food].actual).toBe(100000);
    expect(by[rest.id]).toMatchObject({ actual: 30000, remaining: -10000 });
    expect(b.totals.expense).toEqual({ budget: 520000, actual: 130000, unbudgeted: 0 });
  });

  it("details one budget line: what it covers, the lines behind it, sub-budgets apart, and a 12-month trend", async () => {
    const food = cat("Food & Dining");
    await call("PUT", `/budgets/${food}`, { amount: 500000 });
    await call("PUT", `/budgets/${cat("Restaurants")}`, { amount: 100000 });
    await spend("2027-01-03", -100000, "Groceries");
    await spend("2027-01-05", 5000, "Groceries"); // refund
    await spend("2027-01-10", -30000, "Restaurants"); // its own budget
    await spend("2027-01-12", -7000, "Food & Dining");
    await spend("2026-11-20", -40000, "Groceries");
    await call("POST", "/transactions", {
      account_id: checking, date: "2027-01-15", payee: "Mixed",
      splits: [{ amount: -2000, category_id: cat("Coffee Shops") }, { amount: -9000, category_id: cat("Pharmacy") }],
    });
    // A transfer is never spending.
    await call("POST", "/transactions", { account_id: checking, date: "2027-01-16", splits: [{ amount: -1234, transfer_account_id: savings }] });

    const { status, body } = await call("GET", `/budget/${food}?month=2027-01`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ category: "Food & Dining", budget: 500000, actual: 104000, remaining: 396000 });
    expect(body.actual).toBe(budgetMonth(db, "2027-01", "2027-01-31").items.find((i) => i.category_id === food)!.actual);
    expect(body.parts.map((p: any) => [p.category, p.actual])).toEqual([
      ["Food & Dining:Groceries", 95000],
      ["Food & Dining", 7000],
      ["Food & Dining:Coffee Shops", 2000],
    ]);
    expect(body.sub_budgets).toEqual([{ category_id: cat("Restaurants"), category: "Food & Dining:Restaurants", actual: 30000, own_budget: 100000 }]);
    expect(body.transactions.map((x: any) => [x.date, x.amount])).toEqual([
      ["2027-01-15", -2000], // only this budget's share of the split
      ["2027-01-12", -7000],
      ["2027-01-05", 5000],
      ["2027-01-03", -100000],
    ]);
    expect(body.months).toHaveLength(12);
    expect(body.months.at(-1)).toEqual({ month: "2027-01", actual: 104000 });
    expect(body.months.find((m: any) => m.month === "2026-11").actual).toBe(40000);
    expect(body.months[0].month).toBe("2026-02");

    // An unbudgeted top-level category works the same way, with no budget.
    const pharmacy = await call("GET", `/budget/${cat("Health & Fitness")}?month=2027-01`);
    expect(pharmacy.body).toMatchObject({ budget: null, remaining: null, actual: 9000 });
    expect((await call("GET", "/budget/999999?month=2027-01")).status).toBe(404);
  });

  it("gives 12 months of budget totals for the trend chart", async () => {
    await call("PUT", `/budgets/${cat("Food & Dining")}`, { amount: 500000 });
    await spend("2027-01-03", -100000, "Groceries");
    await spend("2026-12-03", -20000, "Groceries");
    await spend("2026-12-04", -7000, "Fuel"); // no budget
    const { body } = await call("GET", "/budget/trend?month=2027-01");
    expect(body.months).toHaveLength(12);
    expect(body.months.at(-1)).toEqual({ month: "2027-01", budget: 500000, actual: 100000, unbudgeted: 0 });
    expect(body.months.at(-2)).toEqual({ month: "2026-12", budget: 500000, actual: 20000, unbudgeted: 7000 });
    expect(body.months[0].month).toBe("2026-02");
  });

  it("refunds reduce spending; transfers and other categories are unbudgeted or ignored", async () => {
    const food = cat("Food & Dining");
    await call("PUT", `/budgets/${food}`, { amount: 100000 });
    await spend("2027-02-01", -50000, "Groceries");
    await spend("2027-02-02", 8000, "Groceries"); // refund
    await spend("2027-02-03", -12000, "Fuel");
    await call("POST", "/transactions", { account_id: checking, date: "2027-02-04", splits: [{ amount: -70000, transfer_account_id: savings }] });
    const b = budgetMonth(db, "2027-02", "2027-03-01");
    expect(b.items[0].actual).toBe(42000);
    expect(b.unbudgeted).toEqual([expect.objectContaining({ category: "Auto & Transport", actual: 12000 })]);
    expect(b.totals.expense.unbudgeted).toBe(12000);
    expect(b.day).toBe(28); // past month: whole month elapsed
  });

  it("averages the three previous months as a hint", async () => {
    const food = cat("Food & Dining");
    await call("PUT", `/budgets/${food}`, { amount: 100000 });
    await spend("2026-10-15", -30000, "Groceries");
    await spend("2026-11-15", -60000, "Groceries");
    await spend("2026-12-15", -90000, "Groceries");
    await spend("2026-09-15", -999999, "Groceries"); // outside the window
    expect(budgetMonth(db, "2027-01", "2027-01-01").items[0].avg_3m).toBe(60000);
  });

  it("validates input and moves the budget on merge", async () => {
    expect((await call("PUT", `/budgets/${cat("Groceries")}`, { amount: 0 })).status).toBe(400);
    expect((await call("PUT", "/budgets/99999", { amount: 10 })).status).toBe(404);
    expect((await call("GET", "/budget?month=2027-13")).status).toBe(400);
    expect((await call("PUT", `/budgets/${cat("Groceries")}`, { amount: 1000 })).status).toBe(200);
    expect((await call("PUT", `/budgets/${cat("Groceries")}`, { amount: 2000 })).body.amount).toBe(2000);
    await call("POST", `/categories/${cat("Groceries")}/merge`, { into_id: cat("Restaurants") });
    expect((await call("GET", "/budgets")).body.budgets).toEqual([{ category_id: cat("Restaurants"), amount: 2000 }]);
    expect((await call("DELETE", `/budgets/${cat("Restaurants")}`)).status).toBe(204);
    expect((await call("GET", "/budget?month=2027-01")).body.items).toEqual([]);
  });
});
