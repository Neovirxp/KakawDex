import { z } from "zod";
import type { DB } from "./db.js";
import { today } from "./db.js";
import { HttpError } from "./ledger.js";

/**
 * Reports you build and save, Quicken style: a summary (categories or payees in rows, optionally one column per
 * month / quarter / year), a comparison of two periods, or a list of transactions; each filtered by accounts,
 * categories and payees. Transfers between accounts are never counted, as in the other reports.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const RANGE_PRESETS = [
  "this_month",
  "last_month",
  "this_quarter",
  "last_quarter",
  "ytd",
  "last_year",
  "last_12_months",
  "all",
  "custom",
] as const;
const rangeDef = z
  .object({ preset: z.enum(RANGE_PRESETS), from: isoDate.optional(), to: isoDate.optional() })
  .refine((r) => r.preset !== "custom" || (r.from && r.to && r.from <= r.to), { message: "a custom range needs from <= to" });
export type RangeDef = z.infer<typeof rangeDef>;

/** Id 0 in a category filter stands for "no category". */
export const UNCATEGORIZED_ID = 0;

export const customReportDefinition = z.object({
  kind: z.enum(["summary", "comparison", "transactions"]),
  group_by: z.enum(["category", "payee"]).default("category"),
  /** Summary columns: one total, or one per period. */
  interval: z.enum(["none", "month", "quarter", "year"]).default("none"),
  range: rangeDef,
  /** The second period of a comparison. */
  range2: rangeDef.optional(),
  /** Accounts left out. */
  exclude_accounts: z.array(z.number().int().positive()).default([]),
  include_hidden: z.boolean().default(false),
  /** Which categories count; null means all (except transfer-type ones, as Quicken reports do). */
  categories: z.object({ mode: z.enum(["include", "exclude"]), ids: z.array(z.number().int().nonnegative()) }).nullable().default(null),
  /** Only these payees; null means all. */
  payees: z.array(z.number().int().positive()).nullable().default(null),
  sort: z.enum(["name", "amount", "date", "account"]).default("name"),
});
export type CustomReportDefinition = z.infer<typeof customReportDefinition>;

export const savedReportInput = z.object({ name: z.string().trim().min(1).max(120), definition: customReportDefinition });

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
};

/** A preset resolved against today's date; "all" starts at the first transaction. */
export function resolveRange(db: DB, r: RangeDef, now = today()): { from: string; to: string } {
  const [y, m] = now.split("-").map(Number);
  const q = Math.floor((m - 1) / 3);
  switch (r.preset) {
    case "this_month":
      return { from: ymd(y, m, 1), to: ymd(y, m + 1, 0) };
    case "last_month":
      return { from: ymd(y, m - 1, 1), to: ymd(y, m, 0) };
    case "this_quarter":
      return { from: ymd(y, q * 3 + 1, 1), to: ymd(y, q * 3 + 4, 0) };
    case "last_quarter":
      return { from: ymd(y, q * 3 - 2, 1), to: ymd(y, q * 3 + 1, 0) };
    case "ytd":
      return { from: ymd(y, 1, 1), to: now };
    case "last_year":
      return { from: ymd(y - 1, 1, 1), to: ymd(y - 1, 12, 31) };
    case "last_12_months":
      return { from: ymd(y, m - 11, 1), to: ymd(y, m + 1, 0) };
    case "all": {
      const first = (db.prepare("SELECT min(date) AS d FROM transactions").get() as { d: string | null }).d;
      return { from: first ?? now, to: now };
    }
    case "custom":
      return { from: r.from!, to: r.to! };
  }
}

export interface Column {
  key: string;
  from: string;
  to: string;
}

/** The periods of a range, each clipped to it. */
export function periods(range: { from: string; to: string }, interval: CustomReportDefinition["interval"]): Column[] {
  if (interval === "none") return [{ key: "total", ...range }];
  const step = { month: 1, quarter: 3, year: 12 }[interval];
  let [y, m] = range.from.split("-").map(Number);
  if (interval === "quarter") m = Math.floor((m - 1) / 3) * 3 + 1;
  if (interval === "year") m = 1;
  const out: Column[] = [];
  for (;;) {
    const from = ymd(y, m, 1);
    if (from > range.to) break;
    const to = ymd(y, m + step, 0);
    const key = interval === "year" ? `${y}` : interval === "quarter" ? `${y}-Q${(m - 1) / 3 + 1}` : from.slice(0, 7);
    out.push({ key, from: from < range.from ? range.from : from, to: to > range.to ? range.to : to });
    const next = new Date(Date.UTC(y, m - 1 + step, 1));
    [y, m] = [next.getUTCFullYear(), next.getUTCMonth() + 1];
    if (out.length > 1000) throw new HttpError(400, "too many columns");
  }
  return out;
}

interface Line {
  transaction_id: number;
  split_id: number;
  date: string;
  account_id: number;
  account: string;
  payee_id: number | null;
  payee: string | null;
  category_id: number | null;
  category_type: "income" | "expense" | null;
  memo: string | null;
  amount: number;
}

/** The split lines a definition covers over one date range (transfers never count). */
function lines(db: DB, def: CustomReportDefinition, range: { from: string; to: string }): Line[] {
  const where = ["s.transfer_account_id IS NULL", "t.date BETWEEN @from AND @to", "(c.id IS NULL OR c.type != 'transfer')"];
  const params: Record<string, unknown> = { ...range };
  if (!def.include_hidden) where.push("a.active = 1");
  if (def.exclude_accounts.length) where.push(`t.account_id NOT IN (${def.exclude_accounts.map(Number).join(",")})`);
  if (def.payees) where.push(def.payees.length ? `t.payee_id IN (${def.payees.map(Number).join(",")})` : "0");
  if (def.categories) {
    const ids = def.categories.ids.filter((i) => i !== UNCATEGORIZED_ID).map(Number);
    const none = def.categories.ids.includes(UNCATEGORIZED_ID);
    const inList = ids.length ? `s.category_id IN (${ids.join(",")})` : "0";
    where.push(
      def.categories.mode === "include"
        ? `(${inList}${none ? " OR s.category_id IS NULL" : ""})`
        : `(${none ? "s.category_id IS NOT NULL" : "1"} AND (s.category_id IS NULL OR NOT ${inList}))`,
    );
  }
  return db
    .prepare(
      `SELECT t.id AS transaction_id, s.id AS split_id, t.date, t.account_id, a.name AS account,
              t.payee_id, p.name AS payee, s.category_id, c.type AS category_type,
              coalesce(s.memo, t.memo) AS memo, s.amount
       FROM splits s
       JOIN transactions t ON t.id = s.transaction_id
       JOIN accounts a ON a.id = t.account_id
       LEFT JOIN categories c ON c.id = s.category_id
       LEFT JOIN payees p ON p.id = t.payee_id
       WHERE ${where.join(" AND ")}
       ORDER BY t.date, t.id, s.sequence`,
    )
    .all(params) as Line[];
}

function categoryNames(db: DB): Map<number, string> {
  const cats = new Map((db.prepare("SELECT id, name, parent_id FROM categories").all() as { id: number; name: string; parent_id: number | null }[]).map((c) => [c.id, c]));
  const label = (id: number): string => {
    const c = cats.get(id)!;
    return c.parent_id ? `${label(c.parent_id)}:${c.name}` : c.name;
  };
  return new Map([...cats.keys()].map((id) => [id, label(id)]));
}

type SectionKey = "income" | "expense" | "uncategorized";
const sectionOf = (l: Line): SectionKey => l.category_type ?? "uncategorized";
/** Expenses read as positive numbers in their own section, as in the other reports; the rest keep their sign. */
const shown = (section: SectionKey, amount: number) => (section === "expense" ? -amount : amount);

interface Row {
  id: number | null;
  name: string;
  values: number[];
  total: number;
}

/** Rows (categories or payees) per section, with a value per column. */
function summarize(db: DB, def: CustomReportDefinition, columns: Column[], perColumn: Line[][]) {
  const names = categoryNames(db);
  const sections = new Map<SectionKey, Map<string, Row>>();
  const net = columns.map(() => 0);
  perColumn.forEach((ls, ci) => {
    for (const l of ls) {
      const section = sectionOf(l);
      const id = def.group_by === "category" ? l.category_id : l.payee_id;
      const name = def.group_by === "category" ? (l.category_id == null ? "" : names.get(l.category_id)!) : (l.payee ?? "");
      const rows = sections.get(section) ?? sections.set(section, new Map()).get(section)!;
      const key = String(id);
      const row = rows.get(key) ?? rows.set(key, { id, name, values: columns.map(() => 0), total: 0 }).get(key)!;
      row.values[ci] += shown(section, l.amount);
      row.total += shown(section, l.amount);
      net[ci] += l.amount;
    }
  });
  const order: SectionKey[] = ["income", "expense", "uncategorized"];
  return {
    sections: order
      .filter((k) => sections.has(k))
      .map((key) => {
        const rows = [...sections.get(key)!.values()]
          .filter((r) => r.values.some((v) => v !== 0))
          .sort((a, b) => (def.sort === "amount" ? b.total - a.total : a.name.localeCompare(b.name, "es")));
        const totals = columns.map((_, i) => rows.reduce((s, r) => s + r.values[i], 0));
        return { key, rows, totals, total: totals.reduce((s, v) => s + v, 0) };
      }),
    net: { values: net, total: net.reduce((s, v) => s + v, 0) },
  };
}

export function runCustomReport(db: DB, def: CustomReportDefinition, now = today()) {
  const range = resolveRange(db, def.range, now);
  if (def.kind === "transactions") {
    const all = lines(db, def, range);
    const names = categoryNames(db);
    const LIMIT = 5000;
    const groupOf = (l: Line): { key: string; name: string } => {
      switch (def.sort) {
        case "amount":
        case "date":
          return { key: "all", name: "" };
        case "account":
          return { key: `a${l.account_id}`, name: l.account };
        case "name":
          return def.group_by === "payee"
            ? { key: `p${l.payee_id}`, name: l.payee ?? "" }
            : { key: `c${l.category_id}`, name: l.category_id == null ? "" : names.get(l.category_id)! };
      }
    };
    const groups = new Map<string, { key: string; name: string; lines: (Line & { category: string | null })[]; total: number }>();
    for (const l of all.slice(0, LIMIT)) {
      const g = groupOf(l);
      const group = groups.get(g.key) ?? groups.set(g.key, { ...g, lines: [], total: 0 }).get(g.key)!;
      group.lines.push({ ...l, category: l.category_id == null ? null : names.get(l.category_id)! });
      group.total += l.amount;
    }
    const list = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, "es"));
    if (def.sort === "amount") list.forEach((g) => g.lines.sort((a, b) => a.amount - b.amount));
    return {
      kind: "transactions" as const,
      range,
      groups: list,
      total: all.reduce((s, l) => s + l.amount, 0),
      count: all.length,
      truncated: all.length > LIMIT,
    };
  }
  if (def.kind === "comparison") {
    if (!def.range2) throw new HttpError(400, "a comparison needs a second range");
    const range2 = resolveRange(db, def.range2, now);
    const columns = [
      { key: "a", ...range },
      { key: "b", ...range2 },
    ];
    return { kind: "comparison" as const, range, columns, ...summarize(db, def, columns, columns.map((c) => lines(db, def, c))) };
  }
  const columns = periods(range, def.interval);
  const all = lines(db, def, range);
  // One pass over the lines; each goes to the column its date falls in.
  const perColumn = columns.map(() => [] as Line[]);
  let ci = 0;
  for (const l of all) {
    while (ci < columns.length - 1 && l.date > columns[ci].to) ci++;
    perColumn[ci].push(l);
  }
  return { kind: "summary" as const, range, columns, ...summarize(db, def, columns, perColumn) };
}

// --- saved reports -----------------------------------------------------------------

interface SavedRow {
  id: number;
  name: string;
  definition: string;
  source: string | null;
  created_at: string;
  updated_at: string;
}
const toSaved = (r: SavedRow) => ({ ...r, definition: customReportDefinition.parse(JSON.parse(r.definition)) });

export function listSavedReports(db: DB) {
  return (db.prepare("SELECT * FROM saved_reports ORDER BY name COLLATE NOCASE").all() as SavedRow[]).map(toSaved);
}

export function getSavedReport(db: DB, id: number) {
  const r = db.prepare("SELECT * FROM saved_reports WHERE id = ?").get(id) as SavedRow | undefined;
  if (!r) throw new HttpError(404, "report not found");
  return toSaved(r);
}

export function createSavedReport(db: DB, input: z.infer<typeof savedReportInput>) {
  const id = db.prepare("INSERT INTO saved_reports(name, definition) VALUES (?, ?)").run(input.name, JSON.stringify(input.definition)).lastInsertRowid;
  return getSavedReport(db, Number(id));
}

export function updateSavedReport(db: DB, id: number, input: z.infer<typeof savedReportInput>) {
  getSavedReport(db, id);
  db.prepare("UPDATE saved_reports SET name = ?, definition = ?, updated_at = datetime('now') WHERE id = ?").run(input.name, JSON.stringify(input.definition), id);
  return getSavedReport(db, id);
}

export function deleteSavedReport(db: DB, id: number) {
  getSavedReport(db, id);
  db.prepare("DELETE FROM saved_reports WHERE id = ?").run(id);
}
