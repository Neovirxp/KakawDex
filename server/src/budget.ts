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
/** Categories, budgets, and which budget line (or unbudgeted top-level category) each category's spending counts toward. */
function ownership(db: DB) {
  const cats = new Map(
    (db.prepare("SELECT id, parent_id, type, active FROM categories").all() as { id: number; parent_id: number | null; type: string; active: number }[]).map((c) => [c.id, c]),
  );
  const budgets = new Map((db.prepare("SELECT category_id, amount FROM budgets").all() as { category_id: number; amount: number }[]).map((b) => [b.category_id, b.amount]));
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
  return { cats, budgets, owner };
}

export function budgetMonth(db: DB, month: string, now = today()) {
  const { cats, budgets, owner } = ownership(db);
  const paths = categoryPaths(db);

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

/**
 * One line of the budget for a month, as the budget screen counts it: what it covers (the category and the
 * subcategories without a budget of their own), the split lines behind the total, subcategories that have their
 * own budget, and the last 12 months for a trend.
 */
export function budgetLine(db: DB, categoryId: number, month: string) {
  const { cats, budgets, owner } = ownership(db);
  const target = cats.get(categoryId);
  if (!target) throw new HttpError(404, "category not found");
  const paths = categoryPaths(db);
  const type: Kind = target.type === "income" ? "income" : "expense";
  const sign = type === "expense" ? -1 : 1;

  const covered = [...cats.keys()].filter((id) => owner(id).id === categoryId);
  // Direct subcategories with their own budget: shown for navigation, not counted here.
  const ownBudget = [...cats.values()].filter((c) => c.parent_id === categoryId && budgets.has(c.id)).map((c) => c.id);
  const { from, to } = monthRange(month);
  const totals = new Map(totalsByCategory(db, from, to).map((r) => [r.id, r.total]));
  const subtreeTotal = (root: number) => {
    let sum = 0;
    for (const id of cats.keys()) {
      let c = cats.get(id);
      while (c && c.id !== root) c = c.parent_id != null ? cats.get(c.parent_id) : undefined;
      if (c) sum += totals.get(id) ?? 0;
    }
    return sum;
  };

  const parts = covered
    .map((id) => ({ category_id: id, category: paths.get(id) ?? "", actual: sign * (totals.get(id) ?? 0), own_budget: null as number | null }))
    .filter((p) => p.actual !== 0 || p.category_id === categoryId);
  const subBudgets = ownBudget.map((id) => ({ category_id: id, category: paths.get(id) ?? "", actual: sign * subtreeTotal(id), own_budget: budgets.get(id)! }));
  const actual = parts.reduce((s, p) => s + p.actual, 0);

  const list = covered.length ? covered.map(() => "?").join(",") : "NULL";
  const lines = db
    .prepare(
      `SELECT t.id, t.date, a.name AS account_name, p.name AS payee, coalesce(s.memo, t.memo) AS memo, s.amount, s.category_id,
              (SELECT count(*) FROM splits x WHERE x.transaction_id = t.id) AS split_count
       FROM splits s JOIN transactions t ON t.id = s.transaction_id JOIN accounts a ON a.id = t.account_id
       LEFT JOIN payees p ON p.id = t.payee_id
       WHERE s.category_id IN (${list}) AND s.transfer_account_id IS NULL AND t.date BETWEEN ? AND ?
       ORDER BY t.date DESC, t.id DESC`,
    )
    .all(...covered, from, to) as { id: number; date: string; account_name: string; payee: string | null; memo: string | null; amount: number; category_id: number; split_count: number }[];

  const months = [];
  for (let k = 11; k >= 0; k--) {
    const m = shiftMonth(month, -k);
    const r = monthRange(m);
    const row = db
      .prepare(
        `SELECT coalesce(sum(s.amount), 0) AS total FROM splits s JOIN transactions t ON t.id = s.transaction_id
         WHERE s.category_id IN (${list}) AND s.transfer_account_id IS NULL AND t.date BETWEEN ? AND ?`,
      )
      .get(...covered, r.from, r.to) as { total: number };
    months.push({ month: m, actual: sign * row.total });
  }

  const budget = budgets.get(categoryId) ?? null;
  return {
    month,
    from,
    to,
    category_id: categoryId,
    category: paths.get(categoryId) ?? "",
    type,
    budget,
    actual,
    remaining: budget == null ? null : budget - actual,
    parts: parts.sort((a, b) => b.actual - a.actual),
    sub_budgets: subBudgets.sort((a, b) => a.category.localeCompare(b.category)),
    transactions: lines.map((l) => ({ ...l, category: paths.get(l.category_id) ?? "", amount: l.amount })),
    months,
  };
}

/** The budget's expense totals for the 12 months ending at `month` (today's budgets applied to each month). */
export function budgetTrend(db: DB, month: string) {
  const months = [];
  for (let k = 11; k >= 0; k--) {
    const m = shiftMonth(month, -k);
    const b = budgetMonth(db, m, monthRange(m).to);
    months.push({ month: m, ...b.totals.expense });
  }
  return { month, months };
}
