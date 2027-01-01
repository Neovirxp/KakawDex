import type { DB } from "./db.js";
import { buildSuggester, type Suggestion } from "./categorize.js";
import { HttpError, requireAccount } from "./ledger.js";

/**
 * Credit card statements in Mexico follow a regulated layout (CONDUSEF): a "Fecha de corte", a
 * "Saldo deudor total", and a movements table whose rows read
 *   <operation date> <posting date> <description> <+|-> $<amount>
 * with "+" for charges and "-" for payments. Banks that use it (Citibanamex, HSBC, ...) all parse the same way.
 */

const MONTHS: Record<string, number> = {
  ene: 1, jan: 1, feb: 2, mar: 3, abr: 4, apr: 4, may: 5, jun: 6,
  jul: 7, ago: 8, aug: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12, dec: 12,
};
const DATE = String.raw`(\d{1,2})[-/ ]([A-Za-z]{3})[-/ ](\d{4})`;
const MONEY = String.raw`\$\s?([\d,]+\.\d{2})`;
const ROW = new RegExp(String.raw`^${DATE}\s+${DATE}(?:\s+(.+?))?\s+([+-])\s*${MONEY}$`);
/** Months-without-interest table: date, description, original amount, pending, payment due, "NN de NN". */
const MSI_ROW = new RegExp(String.raw`^${DATE}\s+(.+?)\s+${MONEY}\s+${MONEY}\s+${MONEY}\s+0*(\d{1,3}) de 0*(\d{1,3})\b`);

function isoDate(day: string, mon: string, year: string): string | null {
  const m = MONTHS[mon.toLowerCase()];
  const d = Number(day);
  if (!m || d < 1 || d > 31) return null;
  return `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
const cents = (s: string) => Math.round(Number(s.replace(/,/g, "")) * 100);

export interface StatementLine {
  date: string; // operation date
  posted: string;
  description: string;
  /** Signed as the account sees it: charges negative, payments positive. */
  amount: number;
  /**
   * regular: an ordinary charge or payment.
   * installment: the monthly part of a months-without-interest purchase ("3 de 12"); the purchase itself is
   *   recorded once, at full price, so these are usually skipped.
   * msi_purchase: a new months-without-interest purchase (its first installment), at its original amount.
   * cashback: a purchase paid with the card's cashback balance, and the matching "USO DE SALDO ... CASHBACK"
   *   credit. The pair nets to zero on the card; people often record the purchase in a separate cashback account.
   */
  kind: "regular" | "installment" | "msi_purchase" | "cashback";
  installment: { n: number; of: number } | null;
}

export interface ParsedStatement {
  statement_date: string;
  period_start: string | null;
  /** Ledger sign: what is owed comes out negative. */
  ending_balance: number | null;
  lines: StatementLine[];
  /** The statement's own "Total cargos" / "Total abonos", and whether the parsed lines add up to them. */
  totals: { charges: number | null; credits: number | null; matches: boolean | null };
  /**
   * The card's cashback/rewards box, in cents, when the statement has one: HSBC's "Saldo ... generado / vencido /
   * final", or a points box (Citibanamex Premia) converted to pesos at the bank's own rate, with the points kept too.
   */
  rewards: Rewards | null;
}

export interface Rewards {
  earned: number;
  expired: number;
  balance: number | null;
  points?: { earned: number; expired: number; balance: number };
}

/** Text rows of a PDF, top to bottom, each row's pieces left to right joined by a space. */
export async function pdfRows(data: Uint8Array): Promise<string[]> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  let doc;
  try {
    doc = await getDocument({ data, verbosity: 0 }).promise;
  } catch {
    throw new HttpError(400, "not a readable PDF");
  }
  const out: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const content = await (await doc.getPage(p)).getTextContent();
    const rows: { y: number; items: { x: number; s: string }[] }[] = [];
    for (const it of content.items as { str?: string; transform: number[] }[]) {
      const s = it.str?.trim();
      if (!s) continue;
      const [x, y] = [it.transform[4], it.transform[5]];
      let row = rows.find((r) => Math.abs(r.y - y) <= 2);
      if (!row) rows.push((row = { y, items: [] }));
      row.items.push({ x, s });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) out.push(r.items.sort((a, b) => a.x - b.x).map((i) => i.s).join(" ").replace(/\s+/g, " "));
  }
  await doc.cleanup?.();
  return out;
}

const CASHBACK = /USO DE SALDO .*CASHBACK/i;
/** A row of the rewards box, e.g. "SALDO HSBC 2NOW GENERADO 824.93". */
const REWARD_ROW = /^SALDO\b.*\b(GENERADO|VENCIDO|FINAL)\s+\$?\s*([\d,]+(?:\.\d{1,2})?)$/i;

const INT = String.raw`(\d{1,3}(?:,\d{3})*|\d+)`;
/** A points line of a points box: points and their value in pesos, e.g. "7,285 728.50". */
const POINTS_VALUE = new RegExp(String.raw`^${INT}\s+([\d,]+\.\d{2})$`);
/** The box's movements: earned, redeemed, expired, adjusted (labels are images in the PDF, only numbers remain). */
const POINTS_MOVES = new RegExp(String.raw`^${INT}\s+${INT}\s+${INT}\s+-?${INT}$`);
const int = (s: string) => Number(s.replace(/,/g, ""));

/**
 * Citibanamex's "PROGRAMAS DE BENEFICIOS DE LA TARJETA" box for points: the opening points and their value, the
 * card number, the period's earned / redeemed / expired / adjusted points, and the closing points and value. It is
 * only trusted when the points add up.
 */
function readPointsBox(rows: string[], from: number): Rewards | null {
  const box = rows.slice(from + 1, from + 8);
  const values = box.map((r) => r.match(POINTS_VALUE));
  const opening = values.findIndex(Boolean);
  const closing = values.findIndex((v, i) => v && i > opening + 1);
  if (opening < 0 || closing < 0) return null;
  const [, oPts, oValue] = values[opening]!;
  const [, cPts, cValue] = values[closing]!;
  const [open, close] = [int(oPts), int(cPts)];
  // The card number also reads as four numbers; the movements are the row that adds up.
  for (const row of box.slice(opening + 1, closing)) {
    const m = row.match(POINTS_MOVES);
    if (!m) continue;
    const [earned, redeemed, expired, adj] = m.slice(1, 5).map(int);
    const adjusted = row.includes("-") ? -adj : adj;
    if (open + earned - redeemed - expired + adjusted !== close) continue;
    const [pts, pesos] = close > 0 ? [close, cents(cValue)] : [open, cents(oValue)];
    if (pts <= 0) return null;
    const value = (n: number) => Math.round((n * pesos) / pts);
    return { earned: value(earned), expired: value(expired), balance: cents(cValue), points: { earned, expired, balance: close } };
  }
  return null;
}

/** Each cashback credit pays for the closest purchase of the same amount made up to a week before it. */
function pairCashback(lines: StatementLine[]) {
  const days = (a: string, b: string) => (Date.parse(a) - Date.parse(b)) / 864e5;
  for (const cb of lines) {
    if (!CASHBACK.test(cb.description) || cb.kind !== "regular") continue;
    const buy = lines
      .filter((l) => l.kind === "regular" && l.amount === -cb.amount && !CASHBACK.test(l.description))
      .map((l) => ({ l, d: days(cb.date, l.date) }))
      .filter((c) => c.d >= 0 && c.d <= 7)
      .sort((a, b) => a.d - b.d)[0];
    if (!buy) continue;
    cb.kind = "cashback";
    buy.l.kind = "cashback";
  }
}

export function parseStatement(rows: string[]): ParsedStatement {
  let statementDate: string | null = null;
  let periodStart: string | null = null;
  let owed: number | null = null;
  let charges: number | null = null;
  const reward: { earned?: number; expired?: number; balance?: number } = {};
  let pointsBox: Rewards | null = null;
  let credits: number | null = null;
  const lines: StatementLine[] = [];
  const hasDateOrMoney = (r: string | undefined) => !r || new RegExp(DATE).test(r) || new RegExp(MONEY).test(r);
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    if (!statementDate) {
      const m = row.match(new RegExp(String.raw`Fecha de corte:?\s+${DATE}`, "i"));
      if (m) statementDate = isoDate(m[1], m[2], m[3]);
    }
    if (!periodStart) {
      const m = row.match(new RegExp(String.raw`Periodo:?\s+${DATE}\s+al\s+${DATE}`, "i"));
      if (m) periodStart = isoDate(m[1], m[2], m[3]);
    }
    if (owed == null && /Saldo deudor total/i.test(row)) {
      const all = [...row.matchAll(new RegExp(MONEY, "g"))];
      if (all.length) owed = cents(all[all.length - 1][1]);
    }
    const tc = row.match(new RegExp(String.raw`Total cargos\s*\+?\s*${MONEY}`, "i"));
    if (tc) charges = (charges ?? 0) + cents(tc[1]);
    const ta = row.match(new RegExp(String.raw`Total abonos\s*-?\s*${MONEY}`, "i"));
    if (ta) credits = (credits ?? 0) + cents(ta[1]);
    if (!pointsBox && /PROGRAMAS DE BENEFICIOS/i.test(row)) pointsBox = readPointsBox(rows, r);
    const rw = row.match(REWARD_ROW);
    if (rw) {
      const key = ({ GENERADO: "earned", VENCIDO: "expired", FINAL: "balance" } as const)[rw[1].toUpperCase() as "GENERADO"];
      if (key && reward[key] == null) reward[key] = cents(rw[2]);
      continue;
    }
    const msi = row.match(MSI_ROW);
    if (msi) {
      const date = isoDate(msi[1], msi[2], msi[3]);
      if (date && Number(msi[8]) === 1) {
        lines.push({ date, posted: date, description: msi[4].trim(), amount: -cents(msi[5]), kind: "msi_purchase", installment: { n: 1, of: Number(msi[9]) } });
      }
      continue;
    }
    const m = row.match(ROW);
    if (!m) continue;
    const date = isoDate(m[1], m[2], m[3]);
    const posted = isoDate(m[4], m[5], m[6]);
    if (!date || !posted) continue;
    // A long description (e.g. a foreign currency purchase) can sit on the row above, by itself.
    const description = (m[7] ?? (hasDateOrMoney(rows[r - 1]) ? "" : rows[r - 1])).trim() || "—";
    const inst = description.match(/\b0*(\d{1,3}) de 0*(\d{1,3})\b/);
    // HSBC prints cashback spent on a purchase with "+", but its totals count it as a credit.
    const credit = m[8] === "-" || CASHBACK.test(description);
    lines.push({
      date,
      posted,
      description,
      amount: (credit ? 1 : -1) * cents(m[9]),
      kind: inst ? "installment" : "regular",
      installment: inst ? { n: Number(inst[1]), of: Number(inst[2]) } : null,
    });
  }
  pairCashback(lines);
  if (!statementDate) throw new HttpError(422, "couldn't find the statement date (Fecha de corte) in this PDF");
  if (!lines.length) throw new HttpError(422, "couldn't find any movements in this PDF");
  // Banks differ on whether "Total cargos" counts a new months-without-interest purchase in full; accept either.
  const printed = lines.filter((l) => l.kind !== "msi_purchase");
  const chargesOf = (ls: StatementLine[]) => -ls.reduce((t, l) => t + Math.min(l.amount, 0), 0);
  const sumCredits = lines.reduce((t, l) => t + Math.max(l.amount, 0), 0);
  const matches =
    charges == null && credits == null
      ? null
      : (charges == null || charges === chargesOf(printed) || charges === chargesOf(lines)) && (credits == null || credits === sumCredits);
  return {
    statement_date: statementDate,
    period_start: periodStart,
    ending_balance: owed == null ? null : -owed,
    lines,
    totals: { charges, credits, matches },
    rewards:
      reward.earned != null ? { earned: reward.earned, expired: reward.expired ?? 0, balance: reward.balance ?? null } : pointsBox,
  };
}

/** Bank descriptions carry tax ids (RFC) and city codes; keep the readable part. */
export function cleanDescription(s: string): string {
  return (
    s
      .replace(/\b[A-ZÑ&]{3,4}\s?\d{6}[A-Z0-9]{3}(MX)?\b/g, "")
      .replace(/\b0*\d{1,3} de 0*\d{1,3}\b/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/\s+(PUE|MEX|DIF|CIU|GUA|NAT|SN|CR)$/, "") || s.trim()
  );
}

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export interface MatchedLine extends StatementLine {
  payee: string;
  match: { id: number; date: string; payee: string | null; status: string } | null;
  /** For an unmatched cashback purchase: the same purchase already recorded in another account, if any. */
  elsewhere: { id: number; account_id: number; account: string; date: string; payee: string | null } | null;
  /** For a line not yet in the account: the category its description had in the past, if it is clear. */
  suggestion: Suggestion | null;
}

/**
 * Pairs each statement line with a transaction already in the account: same amount, dated from a few days
 * before the operation to a week after it (people record either date), closest date first, each used once.
 */
export function matchStatement(db: DB, accountId: number, parsed: ParsedStatement) {
  requireAccount(db, accountId);
  const from = addDays(parsed.lines.reduce((a, l) => (l.date < a ? l.date : a), parsed.lines[0].date), -5);
  const to = addDays(parsed.lines.reduce((a, l) => (l.posted > a ? l.posted : a), parsed.lines[0].posted), 8);
  const pool = db
    .prepare(
      `SELECT t.id, t.date, t.amount, t.status, p.name AS payee FROM transactions t LEFT JOIN payees p ON p.id = t.payee_id
       WHERE t.account_id = ? AND t.date BETWEEN ? AND ?`,
    )
    .all(accountId, from, to) as { id: number; date: string; amount: number; status: string; payee: string | null }[];
  const used = new Set<number>();
  const dist = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
  // Exact-date pairs first, so a near-duplicate amount a few days off doesn't steal another line's transaction.
  const order = parsed.lines.map((l, i) => i);
  const result: MatchedLine[] = parsed.lines.map((l) => ({ ...l, payee: cleanDescription(l.description), match: null, elsewhere: null, suggestion: null }));
  for (const pass of [0, 1, 3, 8]) {
    for (const i of order) {
      const line = result[i];
      if (line.match) continue;
      const lo = addDays(line.date, -5);
      const hi = addDays(line.posted, 8);
      const best = pool
        .filter((t) => !used.has(t.id) && t.amount === line.amount && t.date >= lo && t.date <= hi)
        .map((t) => ({ t, d: Math.min(dist(t.date, line.date), dist(t.date, line.posted)) }))
        .filter((c) => c.d <= pass)
        .sort((a, b) => a.d - b.d || a.t.id - b.t.id)[0];
      if (best) {
        used.add(best.t.id);
        line.match = { id: best.t.id, date: best.t.date, payee: best.t.payee, status: best.t.status };
      }
    }
  }
  const other = db.prepare(
    `SELECT t.id, t.date, a.id AS account_id, a.name AS account, p.name AS payee FROM transactions t
     JOIN accounts a ON a.id = t.account_id LEFT JOIN payees p ON p.id = t.payee_id
     WHERE t.account_id <> ? AND t.amount = ? AND t.date BETWEEN ? AND ? ORDER BY abs(julianday(t.date) - julianday(?)), t.id`,
  );
  const usedElsewhere = new Set<number>();
  for (const line of result) {
    if (line.match || line.kind !== "cashback" || line.amount >= 0) continue;
    const hits = other.all(accountId, line.amount, addDays(line.date, -5), addDays(line.posted, 8), line.date) as {
      id: number; date: string; account_id: number; account: string; payee: string | null;
    }[];
    const hit = hits.find((h) => !usedElsewhere.has(h.id));
    if (hit) {
      usedElsewhere.add(hit.id);
      line.elsewhere = hit;
    }
  }
  const suggest = buildSuggester(db);
  for (const line of result) {
    if (!line.match) line.suggestion = suggest({ account_id: accountId, amount: line.amount, memo: line.payee });
  }
  return { ...parsed, lines: result, rewards: rewardsTarget(db, accountId, parsed, result) };
}

/**
 * Where the statement's earned cashback would be booked: the card's rewards account, or else the account its
 * cashback purchases are already recorded in; with the category last used for a deposit there, and whether this
 * statement's cashback was already booked.
 */
function rewardsTarget(db: DB, accountId: number, parsed: ParsedStatement, lines: MatchedLine[]) {
  if (!parsed.rewards) return null;
  const card = db.prepare("SELECT rewards_account_id FROM accounts WHERE id = ?").get(accountId) as { rewards_account_id: number | null };
  let target = card.rewards_account_id;
  if (target == null) {
    const counts = new Map<number, number>();
    for (const l of lines) if (l.elsewhere) counts.set(l.elsewhere.account_id, (counts.get(l.elsewhere.account_id) ?? 0) + 1);
    target = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }
  const account = target == null ? null : (db.prepare("SELECT id, name FROM accounts WHERE id = ?").get(target) as { id: number; name: string } | undefined);
  const category = account
    ? (db
        .prepare(
          `SELECT s.category_id FROM transactions t JOIN splits s ON s.transaction_id = t.id
           WHERE t.account_id = ? AND t.amount > 0 AND s.category_id IS NOT NULL
             AND (SELECT count(*) FROM splits x WHERE x.transaction_id = t.id) = 1
           ORDER BY t.date DESC, t.id DESC LIMIT 1`,
        )
        .get(account.id) as { category_id: number } | undefined)
    : undefined;
  const booked = !!db.prepare("SELECT 1 FROM transactions WHERE client_id = ?").get(rewardsClientId(accountId, parsed.statement_date));
  // Entered by hand before imports booked it: a deposit of exactly what was earned, from a week before the cut-off
  // to a month after it.
  const recorded =
    account && !booked && parsed.rewards.earned > 0
      ? ((db
          .prepare(
            `SELECT id, date FROM transactions WHERE account_id = ? AND amount = ?
               AND date BETWEEN date(?, '-7 days') AND date(?, '+31 days')
             ORDER BY abs(julianday(date) - julianday(?)) LIMIT 1`,
          )
          .get(account.id, parsed.rewards.earned, parsed.statement_date, parsed.statement_date, parsed.statement_date) as
          | { id: number; date: string }
          | undefined) ?? null)
      : null;
  return {
    ...parsed.rewards,
    account_id: account?.id ?? null,
    account_name: account?.name ?? null,
    category_id: category?.category_id ?? null,
    client_id: rewardsClientId(accountId, parsed.statement_date),
    booked,
    recorded,
  };
}

/** Booking a statement's cashback twice is the same transaction. */
export const rewardsClientId = (cardId: number, statementDate: string) => `stmtrw:${cardId}:${statementDate}`;
