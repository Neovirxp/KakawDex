import type { DB } from "./db.js";
import { today } from "./db.js";

/** Inclusive list of YYYY-MM between two dates. */
function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split("-").map(Number);
  const [ty, tm] = to.slice(0, 7).split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) (m = 1), y++;
  }
  return out;
}

function monthEnd(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${ym}-${String(d).padStart(2, "0")}`;
}

export function defaultRange(months = 12, end = today()): { from: string; to: string } {
  const [y, m] = end.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - months, 1));
  return { from: start.toISOString().slice(0, 10), to: end };
}

/**
 * Totals by category over a date range. Expenses are returned as positive numbers.
 * `level=top` rolls subcategories into their top-level parent; `level=leaf` keeps them apart.
 */
export function spendingByCategory(
  db: DB,
  opts: { from: string; to: string; type: "expense" | "income"; level: "top" | "leaf"; account_id?: number },
) {
  const rows = db
    .prepare(
      `WITH RECURSIVE tree(id, top_id) AS (
         SELECT id, id FROM categories WHERE parent_id IS NULL
         UNION ALL SELECT c.id, tree.top_id FROM categories c JOIN tree ON c.parent_id = tree.id)
       SELECT ${opts.level === "top" ? "tree.top_id" : "c.id"} AS category_id,
              sum(s.amount) AS total, count(DISTINCT t.id) AS transaction_count
       FROM splits s
       JOIN transactions t ON t.id = s.transaction_id
       JOIN categories c ON c.id = s.category_id
       JOIN tree ON tree.id = c.id
       WHERE c.type = @type AND s.transfer_account_id IS NULL
         AND t.date BETWEEN @from AND @to
         AND (@account_id IS NULL OR t.account_id = @account_id)
       GROUP BY 1`,
    )
    .all({ ...opts, account_id: opts.account_id ?? null }) as { category_id: number; total: number; transaction_count: number }[];

  const names = new Map(
    (db.prepare("SELECT id, name, parent_id FROM categories").all() as any[]).map((c) => [c.id, c]),
  );
  const label = (id: number): string => {
    const c = names.get(id);
    return c.parent_id ? `${label(c.parent_id)}:${c.name}` : c.name;
  };
  const sign = opts.type === "expense" ? -1 : 1;
  const items = rows
    .map((r) => ({ category_id: r.category_id, category: label(r.category_id), total: sign * r.total, transaction_count: r.transaction_count }))
    .filter((r) => r.total !== 0)
    .sort((a, b) => b.total - a.total);
  return { ...opts, total: items.reduce((s, r) => s + r.total, 0), items };
}

/** Totals by payee over a date range (categorized income or expense only; transfers excluded). */
export function byPayee(db: DB, opts: { from: string; to: string; type: "expense" | "income"; account_id?: number; limit?: number }) {
  const sign = opts.type === "expense" ? -1 : 1;
  const rows = db
    .prepare(
      `SELECT t.payee_id, coalesce(p.name, '') AS payee, sum(s.amount) AS total, count(DISTINCT t.id) AS transaction_count
       FROM splits s
       JOIN transactions t ON t.id = s.transaction_id
       JOIN categories c ON c.id = s.category_id
       LEFT JOIN payees p ON p.id = t.payee_id
       WHERE c.type = @type AND s.transfer_account_id IS NULL
         AND t.date BETWEEN @from AND @to
         AND (@account_id IS NULL OR t.account_id = @account_id)
       GROUP BY t.payee_id`,
    )
    .all({ from: opts.from, to: opts.to, type: opts.type, account_id: opts.account_id ?? null }) as {
    payee_id: number | null;
    payee: string;
    total: number;
    transaction_count: number;
  }[];
  const items = rows
    .map((r) => ({ ...r, total: sign * r.total }))
    .filter((r) => r.total !== 0)
    .sort((a, b) => b.total - a.total);
  return { ...opts, total: items.reduce((s, r) => s + r.total, 0), items: items.slice(0, opts.limit ?? 50) };
}

/** Income vs expenses per month. Transfers between your own accounts are excluded. */
export function cashflow(db: DB, opts: { from: string; to: string }) {
  const rows = db
    .prepare(
      `SELECT substr(t.date, 1, 7) AS month,
              sum(CASE WHEN c.type = 'income' THEN s.amount ELSE 0 END) AS income,
              sum(CASE WHEN c.type = 'expense' THEN -s.amount ELSE 0 END) AS expenses,
              sum(CASE WHEN c.id IS NULL AND s.transfer_account_id IS NULL THEN s.amount ELSE 0 END) AS uncategorized
       FROM splits s
       JOIN transactions t ON t.id = s.transaction_id
       LEFT JOIN categories c ON c.id = s.category_id
       WHERE s.transfer_account_id IS NULL AND t.date BETWEEN @from AND @to
       GROUP BY 1`,
    )
    .all(opts) as { month: string; income: number; expenses: number; uncategorized: number }[];
  const byMonth = new Map(rows.map((r) => [r.month, r]));
  const months = monthsBetween(opts.from, opts.to).map((month) => {
    const r = byMonth.get(month) ?? { income: 0, expenses: 0, uncategorized: 0 };
    return { month, income: r.income, expenses: r.expenses, net: r.income - r.expenses, uncategorized: r.uncategorized };
  });
  const sum = (k: "income" | "expenses" | "net") => months.reduce((s, m) => s + m[k], 0);
  return { ...opts, totals: { income: sum("income"), expenses: sum("expenses"), net: sum("net") }, months };
}

/**
 * Net worth at each month end. Investment holdings are only known as a snapshot (units x last
 * price), so for history they are approximated: each holding counts from the month of its
 * account's first investment transaction. Without this, cash spent buying them would show as a
 * loss until the current month.
 */
/**
 * Month-end balance of each account over a range (cash plus, from the month the account started holding
 * investments, today's holdings value, which is an estimate for past months).
 */
export function accountBalances(db: DB, opts: { from: string; to: string; include_hidden?: boolean; account_id?: number }) {
  const accounts = db
    .prepare("SELECT id, name, kind, active FROM accounts WHERE (active = 1 OR @all = 1) AND (@id IS NULL OR id = @id) ORDER BY sort_order, name")
    .all({ all: opts.include_hidden || opts.account_id ? 1 : 0, id: opts.account_id ?? null }) as { id: number; name: string; kind: string; active: number }[];
  const months = monthsBetween(opts.from, opts.to);
  const opening = new Map<number, number>();
  for (const r of db
    .prepare("SELECT account_id, sum(amount) AS bal FROM transactions WHERE date < @start GROUP BY 1")
    .all({ start: `${months[0]}-01` }) as { account_id: number; bal: number }[]) {
    opening.set(r.account_id, r.bal);
  }
  const deltas = db
    .prepare(
      `SELECT account_id, substr(date, 1, 7) AS month, sum(amount) AS delta FROM transactions
       WHERE date BETWEEN @start AND @end GROUP BY 1, 2`,
    )
    .all({ start: `${months[0]}-01`, end: opts.to }) as { account_id: number; month: string; delta: number }[];
  const holdings = db
    .prepare(
      `SELECT h.account_id, round(h.units * h.price * 100) AS v,
              (SELECT substr(min(t.date), 1, 7) FROM transactions t WHERE t.account_id = h.account_id AND t.is_investment = 1) AS since
       FROM holdings h`,
    )
    .all() as { account_id: number; v: number; since: string | null }[];
  const currentMonth = today().slice(0, 7);
  const byMonth = new Map<string, Map<number, number>>();
  for (const d of deltas) (byMonth.get(d.month) ?? byMonth.set(d.month, new Map()).get(d.month)!).set(d.account_id, d.delta);

  const series = new Map(accounts.map((a) => [a.id, [] as number[]]));
  const estimated: boolean[] = [];
  const bal = new Map(opening);
  for (const month of months) {
    for (const [id, delta] of byMonth.get(month) ?? []) bal.set(id, (bal.get(id) ?? 0) + delta);
    let est = false;
    for (const a of accounts) {
      let v = bal.get(a.id) ?? 0;
      for (const h of holdings) {
        if (h.account_id !== a.id || month < (h.since ?? currentMonth)) continue;
        v += h.v;
        if (month < currentMonth) est = true;
      }
      series.get(a.id)!.push(v);
    }
    estimated.push(est);
  }
  return {
    from: opts.from,
    to: opts.to,
    months,
    holdings_estimated: estimated,
    accounts: accounts.map((a) => ({ id: a.id, name: a.name, kind: a.kind, active: !!a.active, balances: series.get(a.id)! })),
  };
}

export function netWorth(db: DB, opts: { from: string; to: string; include_hidden?: boolean }) {
  // Like Quicken's sidebar, hidden (inactive) accounts are left out unless asked for.
  const b = accountBalances(db, opts);
  const points = b.months.map((month, i) => {
    let assets = 0;
    let liabilities = 0;
    for (const a of b.accounts) {
      if (a.kind === "credit" || a.kind === "liability") liabilities += a.balances[i];
      else assets += a.balances[i];
    }
    return { month, date: monthEnd(month) > opts.to ? opts.to : monthEnd(month), assets, liabilities, net_worth: assets + liabilities, holdings_estimated: b.holdings_estimated[i] };
  });
  return { ...opts, include_hidden: !!opts.include_hidden, points };
}
