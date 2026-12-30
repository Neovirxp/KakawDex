import { z } from "zod";
import type { DB } from "./db.js";
import { today } from "./db.js";
import { categoryPaths, createTransaction, HttpError, requireAccount, resolvePayee, splitInput, transactionInput } from "./ledger.js";

export const FREQUENCIES = ["weekly", "biweekly", "semimonthly", "monthly", "quarterly", "yearly"] as const;
export type Frequency = (typeof FREQUENCIES)[number];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const scheduleInput = z.object({
  account_id: z.number().int().positive(),
  payee: z.string().trim().max(200).nullish(),
  memo: z.string().trim().max(500).nullish().transform((s) => s || null),
  frequency: z.enum(FREQUENCIES),
  next_date: isoDate,
  end_date: isoDate.nullish(),
  active: z.boolean().default(true),
  splits: z.array(splitInput).min(1).max(100),
});
export type ScheduleInput = z.infer<typeof scheduleInput>;

/** What the user confirms: by default the schedule's own values; each field can be changed for this one time. */
export const enterInput = transactionInput.partial().extend({ client_id: z.string().trim().min(8).max(64).nullish() });

// ---- dates -------------------------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, "0");
const fmt = (y: number, m0: number, d: number) => {
  const dt = new Date(y, m0, d);
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
};
const daysIn = (y: number, m0: number) => new Date(y, m0 + 1, 0).getDate();

/** The occurrence after `date`. Month-based frequencies land on `anchorDay`, clamped to short months. */
export function nextOccurrence(date: string, frequency: Frequency, anchorDay: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const m0 = m - 1;
  const months = (n: number) => {
    const ty = y + Math.floor((m0 + n) / 12);
    const tm = (((m0 + n) % 12) + 12) % 12;
    return fmt(ty, tm, Math.min(anchorDay, daysIn(ty, tm)));
  };
  switch (frequency) {
    case "weekly":
      return fmt(y, m0, d + 7);
    case "biweekly":
      return fmt(y, m0, d + 14);
    case "semimonthly": {
      // Mexican "quincena": the 15th and the last day of each month.
      const last = daysIn(y, m0);
      if (d < 15) return fmt(y, m0, 15);
      if (d < last) return fmt(y, m0, last);
      return fmt(y, m0 + 1, 15);
    }
    case "monthly":
      return months(1);
    case "quarterly":
      return months(3);
    case "yearly":
      return months(12);
  }
}

// ---- storage -----------------------------------------------------------------------------------

interface Row {
  id: number;
  account_id: number;
  account_name: string;
  payee: string | null;
  memo: string | null;
  amount: number;
  splits: string;
  frequency: Frequency;
  next_date: string;
  anchor_day: number;
  end_date: string | null;
  active: number;
}

type StoredSplit = { amount: number; category_id: number | null; transfer_account_id: number | null; memo: string | null };

function validate(db: DB, input: ScheduleInput) {
  requireAccount(db, input.account_id);
  for (const s of input.splits) {
    if (s.category_id && !db.prepare("SELECT 1 FROM categories WHERE id = ?").get(s.category_id)) throw new HttpError(400, `category ${s.category_id} does not exist`);
    if (s.transfer_account_id) {
      if (s.transfer_account_id === input.account_id) throw new HttpError(400, "a transfer must go to a different account");
      requireAccount(db, s.transfer_account_id);
    }
  }
  if (input.end_date && input.end_date < input.next_date) throw new HttpError(400, "end_date is before next_date");
}

const toStored = (splits: ScheduleInput["splits"]): StoredSplit[] =>
  splits.map((s) => ({ amount: s.amount, category_id: s.category_id ?? null, transfer_account_id: s.transfer_account_id ?? null, memo: s.memo ?? null }));

function rowOut(db: DB, r: Row, paths: Map<number, string>, accounts: Map<number, string>, now: string) {
  const splits = (JSON.parse(r.splits) as StoredSplit[]).map((s) => ({
    ...s,
    category: s.category_id ? (paths.get(s.category_id) ?? null) : null,
    transfer_account_name: s.transfer_account_id ? (accounts.get(s.transfer_account_id) ?? null) : null,
  }));
  const one = splits.length === 1 ? splits[0] : null;
  const daysUntil = Math.round((Date.parse(r.next_date) - Date.parse(now)) / 86_400_000);
  return {
    id: r.id,
    account_id: r.account_id,
    account_name: r.account_name,
    payee: r.payee,
    memo: r.memo,
    amount: r.amount,
    splits,
    category_label: one ? (one.transfer_account_name ? `[${one.transfer_account_name}]` : one.category) : "— Split —",
    frequency: r.frequency,
    next_date: r.next_date,
    end_date: r.end_date,
    active: !!r.active,
    days_until: daysUntil,
    status: !r.active ? "finished" : daysUntil < 0 ? "overdue" : daysUntil === 0 ? "due" : "upcoming",
  };
}

const SELECT = `SELECT s.*, a.name AS account_name, p.name AS payee
  FROM schedules s JOIN accounts a ON a.id = s.account_id LEFT JOIN payees p ON p.id = s.payee_id`;

export function listSchedules(db: DB, now = today()) {
  const rows = db.prepare(`${SELECT} ORDER BY s.active DESC, s.next_date, s.id`).all() as Row[];
  const paths = categoryPaths(db);
  const accounts = new Map((db.prepare("SELECT id, name FROM accounts").all() as { id: number; name: string }[]).map((a) => [a.id, a.name]));
  return rows.map((r) => rowOut(db, r, paths, accounts, now));
}

export function getSchedule(db: DB, id: number, now = today()) {
  const found = listSchedules(db, now).find((s) => s.id === id);
  if (!found) throw new HttpError(404, `schedule ${id} not found`);
  return found;
}

export function createSchedule(db: DB, input: ScheduleInput, quickenPk: number | null = null) {
  validate(db, input);
  const amount = input.splits.reduce((s, x) => s + x.amount, 0);
  const id = db
    .prepare(
      `INSERT INTO schedules (account_id, payee_id, memo, amount, splits, frequency, next_date, anchor_day, end_date, active, quicken_pk)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.account_id,
      resolvePayee(db, input.payee),
      input.memo,
      amount,
      JSON.stringify(toStored(input.splits)),
      input.frequency,
      input.next_date,
      Number(input.next_date.slice(8, 10)),
      input.end_date ?? null,
      input.active ? 1 : 0,
      quickenPk,
    ).lastInsertRowid as number;
  return getSchedule(db, id);
}

export function updateSchedule(db: DB, id: number, input: ScheduleInput) {
  getSchedule(db, id);
  validate(db, input);
  db.prepare(
    `UPDATE schedules SET account_id = ?, payee_id = ?, memo = ?, amount = ?, splits = ?, frequency = ?, next_date = ?, anchor_day = ?, end_date = ?, active = ? WHERE id = ?`,
  ).run(
    input.account_id,
    resolvePayee(db, input.payee),
    input.memo,
    input.splits.reduce((s, x) => s + x.amount, 0),
    JSON.stringify(toStored(input.splits)),
    input.frequency,
    input.next_date,
    Number(input.next_date.slice(8, 10)),
    input.end_date ?? null,
    input.active ? 1 : 0,
    id,
  );
  return getSchedule(db, id);
}

export function deleteSchedule(db: DB, id: number) {
  if (!db.prepare("DELETE FROM schedules WHERE id = ?").run(id).changes) throw new HttpError(404, `schedule ${id} not found`);
}

/** Moves the reminder to its next occurrence; past the end date it finishes. */
function advance(db: DB, id: number) {
  const r = db.prepare("SELECT next_date, frequency, anchor_day, end_date FROM schedules WHERE id = ?").get(id) as Pick<Row, "next_date" | "frequency" | "anchor_day" | "end_date">;
  const next = nextOccurrence(r.next_date, r.frequency, r.anchor_day);
  const finished = r.end_date != null && next > r.end_date;
  db.prepare("UPDATE schedules SET next_date = ?, active = CASE WHEN ? THEN 0 ELSE active END WHERE id = ?").run(next, finished ? 1 : 0, id);
}

export function skipSchedule(db: DB, id: number) {
  return db.transaction(() => {
    const s = getSchedule(db, id);
    if (!s.active) throw new HttpError(409, "this reminder has finished");
    advance(db, id);
    return getSchedule(db, id);
  })();
}

/**
 * Records the current occurrence as a real transaction (with any one-time changes) and moves the reminder on.
 * With a client_id it is safe to retry: a repeat creates nothing and does not advance twice.
 */
export function enterSchedule(db: DB, id: number, overrides: z.infer<typeof enterInput>) {
  return db.transaction(() => {
    const s = getSchedule(db, id);
    if (!s.active) throw new HttpError(409, "this reminder has finished");
    const input = transactionInput.parse({
      account_id: s.account_id,
      date: s.next_date,
      payee: s.payee,
      memo: s.memo,
      splits: s.splits.map(({ amount, category_id, transfer_account_id, memo }) => ({ amount, category_id, transfer_account_id, memo })),
      ...Object.fromEntries(Object.entries(overrides).filter(([, v]) => v !== undefined)),
    });
    const { created, transaction } = createTransaction(db, input);
    if (created) advance(db, id);
    return { created, transaction, schedule: getSchedule(db, id) };
  })();
}
