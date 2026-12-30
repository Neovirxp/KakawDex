import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { openDb } from "../src/db.js";

const TOKEN = "test-token-0123456789abcdef";
let call: (m: string, u: string, p?: unknown) => Promise<{ status: number; body: any }>;
let db: ReturnType<typeof openDb>;
let checking: number;
const cat = (name: string) => (db.prepare("SELECT id FROM categories WHERE name = ?").get(name) as { id: number }).id;
const catRow = (id: number) => db.prepare("SELECT * FROM categories WHERE id = ?").get(id) as any;

beforeEach(async () => {
  db = openDb(":memory:");
  const app = buildApp(db, { token: TOKEN, corsOrigins: [] });
  call = async (method, url, payload) => {
    const r = await app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${TOKEN}` } });
    return { status: r.statusCode, body: r.body ? r.json() : null };
  };
  checking = (await call("POST", "/accounts", { name: "Checking", kind: "bank" })).body.id;
});

describe("categories", () => {
  it("lists categories in tree order, children right after their parent", async () => {
    const auto = (await call("POST", "/categories", { name: "Auto", type: "expense" })).body.id;
    await call("POST", "/categories", { name: "Gas", type: "expense", parent_id: auto });
    const paths: string[] = (await call("GET", "/categories")).body.categories.map((c: any) => c.path);
    const i = paths.indexOf("Auto");
    expect(paths[i + 1]).toBe("Auto:Gas");
    expect(paths.indexOf("Auto & Transport")).toBeGreaterThan(i + 1);
  });

  it("renames, moves and hides a category", async () => {
    const id = (await call("POST", "/categories", { name: "Snacks", type: "expense" })).body.id;
    const r = await call("PATCH", `/categories/${id}`, { name: "Treats", parent_id: cat("Food & Dining"), active: false });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ path: "Food & Dining:Treats", active: false });
    const top = await call("PATCH", `/categories/${id}`, { parent_id: null });
    expect(top.body.path).toBe("Treats");
  });

  it("rejects moving under itself, across types, or onto a duplicate name", async () => {
    const food = cat("Food & Dining");
    expect((await call("PATCH", `/categories/${food}`, { parent_id: cat("Groceries") })).status).toBe(400);
    expect((await call("PATCH", `/categories/${cat("Groceries")}`, { parent_id: cat("Salary") })).status).toBe(400);
    expect((await call("PATCH", `/categories/${cat("Fast Food")}`, { name: "groceries" })).status).toBe(409);
    expect((await call("PATCH", `/categories/${cat("Transfer")}`, { name: "x" })).status).toBe(400);
  });

  it("merges: moves transactions and subcategories, then deletes the source", async () => {
    // "Dining Out" with a child "Coffee" and a child "Restaurants" that clashes with the target's child
    const dining = (await call("POST", "/categories", { name: "Dining Out", type: "expense" })).body.id;
    const coffee = (await call("POST", "/categories", { name: "Coffee", type: "expense", parent_id: dining })).body.id;
    const rest2 = (await call("POST", "/categories", { name: "Restaurants", type: "expense", parent_id: dining })).body.id;
    const post = (category_id: number, amount: number) =>
      call("POST", "/transactions", { account_id: checking, date: "2026-01-01", splits: [{ amount, category_id }] });
    await post(dining, -100);
    await post(coffee, -200);
    await post(rest2, -300);
    const food = cat("Food & Dining");
    const foodRestaurants = (db.prepare("SELECT id FROM categories WHERE name = 'Restaurants' AND parent_id = ?").get(food) as any).id;

    const r = await call("POST", `/categories/${dining}/merge`, { into_id: food });
    expect(r.status).toBe(200);
    expect(r.body.splits_moved).toBe(1);
    expect(catRow(dining)).toBeUndefined();
    expect(catRow(coffee).parent_id).toBe(food); // moved under the target
    expect(catRow(rest2)).toBeUndefined(); // absorbed by the same-named child
    const amounts = (id: number) => (db.prepare("SELECT amount FROM splits WHERE category_id = ?").all(id) as any[]).map((x) => x.amount);
    expect(amounts(food)).toEqual([-100]);
    expect(amounts(coffee)).toEqual([-200]);
    expect(amounts(foodRestaurants)).toEqual([-300]);
    // totals unchanged
    const { body } = await call("GET", "/reports/spending?from=2026-01-01&to=2026-01-31");
    expect(body.total).toBe(600);
  });

  it("refuses merges across types, into itself or into its own child", async () => {
    const food = cat("Food & Dining");
    expect((await call("POST", `/categories/${food}/merge`, { into_id: cat("Salary") })).status).toBe(400);
    expect((await call("POST", `/categories/${food}/merge`, { into_id: food })).status).toBe(400);
    expect((await call("POST", `/categories/${food}/merge`, { into_id: cat("Groceries") })).status).toBe(400);
    expect(catRow(food)).toBeDefined();
  });
});

describe("accounts", () => {
  it("deletes an empty account but refuses one with transactions", async () => {
    const empty = (await call("POST", "/accounts", { name: "Empty", kind: "cash" })).body.id;
    expect((await call("DELETE", `/accounts/${empty}`)).status).toBe(204);
    await call("POST", "/transactions", { account_id: checking, date: "2026-01-01", splits: [{ amount: 1 }] });
    expect((await call("DELETE", `/accounts/${checking}`)).status).toBe(409);
  });

  it("refuses deleting an account that only appears as a transfer target", async () => {
    const savings = (await call("POST", "/accounts", { name: "Savings", kind: "bank" })).body.id;
    await call("POST", "/transactions", { account_id: checking, date: "2026-01-01", splits: [{ amount: -5, transfer_account_id: savings }] });
    expect((await call("DELETE", `/accounts/${savings}`)).status).toBe(409);
  });

  it("renames, hides and reorders", async () => {
    const r = await call("PATCH", `/accounts/${checking}`, { name: "Main", active: false, sort_order: 9 });
    expect(r.body).toMatchObject({ name: "Main", active: false, sort_order: 9 });
  });
});
