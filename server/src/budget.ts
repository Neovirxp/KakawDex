import { z } from "zod";
import type { DB } from "./db.js";
import { today } from "./db.js";
import { categoryPaths, HttpError } from "./ledger.js";

export const budgetInput = z.object({ amount: z.number().int().positive().max(1e13) });
export const monthParam = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

type Kind = "expense" | "income";

function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}`, days: last };
}

function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Signed split totals per category over a date range (categorized income/expense only, no transfers). */
function totalsByCategory(db: DB, from: string, to: string) {
  return db
    .prepare(
      `SELECT s.category_id AS id, sum(s.amount) AS total
       FROM splits s JOIN transactions t ON t.id = s.transaction_id JOIN categories c ON c.id = s.category_id
       WHERE c.type IN ('expense', 'income') AND s.transfer_account_id IS NULL AND t.date BETWEEN ? AND ?
       GROUP BY s.category_id`,
    )
    .all(from, to) as { id: number; total: number }[];
}

/**
 * Budget vs actual for one month. Each line of spending counts toward the nearest budgeted category at or
 * above it (so a budget on "Food" covers "Food:Restaurants" unless that one has its own budget); nothing is
 * counted twice. Spending under no budget is grouped by its top-level category as "unbudgeted".
 */
export function budgetMonth(db: DB, month: string, now = today()) {
  const cats = new Map(
    (db.prepare("SELECT id, parent_id, type, active FROM categories").all() as { id: number; parent_id: number | null; type: string; active: number }[]).map((c) => [c.id, c]),
  );
  const budgets = new Map((db.prepare("SELECT category_id, amount FROM budgets").all() as { category_id: number; amount: number }[]).map((b) => [b.category_id, b.amount]));
  const paths = categoryPaths(db);

  const owner = (id: number): { id: number; budgeted: boolean } => {
    let c = cats.get(id);
    let top = id;
    while (c) {
      if (budgets.has(c.id)) return { id: c.id, budgeted: true };
      top = c.id;
      c = c.parent_id != null ? cats.get(c.parent_id) : undefined;
    }
    return { id: top, budgeted: false };
  };

  const collect = (from: string, to: string) => {
    const budgeted = new Map<number, number>();
    const unbudgeted = new Map<number, number>();
    for (const r of totalsByCategory(db, from, to)) {
      const o = owner(r.id);
      const into = o.budgeted ? budgeted : unbudgeted;
      into.set(o.id, (into.get(o.id) ?? 0) + r.total);
    }
    return { budgeted, unbudgeted };
  };

  const { from, to, days } = monthRange(month);
  const actual = collect(from, to);
  // Average of the three full months before this one, as a hint for setting amounts.
  const hist = collect(monthRange(shiftMonth(month, -3)).from, monthRange(shiftMonth(month, -1)).to);
  const avg = (m: Map<number, number>, id: number, sign: number) => Math.round((sign * (m.get(id) ?? 0)) / 3);

  const signOf = (k: Kind) => (k === "expense" ? -1 : 1);
  const kindOf = (id: number) => (cats.get(id)?.type === "income" ? "income" : "expense") as Kind;

  const items = [...budgets]
    .filter(([id]) => cats.has(id))
    .map(([id, amount]) => {
      const type = kindOf(id);
      const sign = signOf(type);
      const spent = sign * (actual.budgeted.get(id) ?? 0);
      return { category_id: id, category: paths.get(id) ?? "", type, budget: amount, actual: spent, remaining: amount - spent, avg_3m: avg(hist.budgeted, id, sign) };
    })
    .sort((a, b) => a.category.localeCompare(b.category));

  const unbudgeted = [...actual.unbudgeted]
    .map(([id, total]) => {
      const type = kindOf(id);
      const sign = signOf(type);
      return { category_id: id, category: paths.get(id) ?? "", type, actual: sign * total, avg_3m: avg(hist.unbudgeted, id, sign) };
    })
    .filter((u) => u.actual !== 0)
    .sort((a, b) => b.actual - a.actual);

  const sum = (k: Kind) => {
    const mine = items.filter((i) => i.type === k);
    const loose = unbudgeted.filter((u) => u.type === k);
    return {
      budget: mine.reduce((s, i) => s + i.budget, 0),
      actual: mine.reduce((s, i) => s + i.actual, 0),
      unbudgeted: loose.reduce((s, u) => s + u.actual, 0),
    };
  };

  const current = now.slice(0, 7) === month;
  return {
    month,
    from,
    to,
    days_in_month: days,
    // How far through the month we are (1..days for the current month, days for past ones, 0 for future).
    day: current ? Number(now.slice(8, 10)) : month < now.slice(0, 7) ? days : 0,
    totals: { expense: sum("expense"), income: sum("income") },
    items,
    unbudgeted,
  };
}

export function setBudget(db: DB, categoryId: number, amount: number) {
  const c = db.prepare("SELECT type FROM categories WHERE id = ?").get(categoryId) as { type: string } | undefined;
  if (!c) throw new HttpError(404, `category ${categoryId} not found`);
  if (c.type === "transfer") throw new HttpError(400, "transfers can't have a budget");
  db.prepare(
    "INSERT INTO budgets (category_id, amount) VALUES (?, ?) ON CONFLICT(category_id) DO UPDATE SET amount = excluded.amount, updated_at = datetime('now')",
  ).run(categoryId, amount);
  return { category_id: categoryId, amount };
}

export function deleteBudget(db: DB, categoryId: number) {
  db.prepare("DELETE FROM budgets WHERE category_id = ?").run(categoryId);
}

/** All budgets with their category, for the editor. */
export function listBudgets(db: DB) {
  return db.prepare("SELECT category_id, amount FROM budgets").all() as { category_id: number; amount: number }[];
}
