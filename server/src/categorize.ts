import { z } from "zod";
import type { DB } from "./db.js";
import { categoryPaths, HttpError, updateTransaction, getTransaction } from "./ledger.js";

// ---------------------------------------------------------------------------
// Category suggestions learned from the register itself.
//
// Each categorized transaction is a small document (payee + memo). A new line's
// text is compared word by word against them, rare words counting more than
// common ones, and the category (or transfer account) with the most weight wins.
// Nothing is configured: the suggestions follow whatever the user has done.
// ---------------------------------------------------------------------------

/** Words that say nothing about the merchant. Everything else is weighed by rarity. */
const STOP = new Set(["de", "del", "la", "las", "el", "los", "en", "con", "por", "para", "the", "and", "com", "inc", "www", "sa", "cv", "mx", "mex"]);

/** Lowercase words without accents or digits ("SORIANA886 Puebla" -> soriana, puebla). */
export function tokens(text: string | null | undefined): string[] {
  if (!text) return [];
  const words = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\d+/g, " ")
    .split(/[^a-z]+/);
  return [...new Set(words.filter((w) => w.length >= 3 && !STOP.has(w)))];
}

/** Same word, or one is the start of the other (amazon / amazoncom), or a long one inside the other (tatema / latatema). */
function wordsMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= 4 && long.startsWith(short)) return true;
  return short.length >= 5 && long.includes(short);
}

/** Weight of a word that no categorized transaction has, relative to the line's most telling known word. */
const UNKNOWN_SHARE = 0.2;

export interface Suggestion {
  category_id: number | null;
  transfer_account_id: number | null;
  label: string;
  confidence: "high" | "medium";
  /** How many past transactions back it. */
  evidence: number;
}

interface Doc {
  words: string[];
  amount: number;
  account_id: number;
  key: string;
  ageDays: number;
}

export interface SuggestInput {
  account_id: number;
  amount: number;
  payee?: string | null;
  memo?: string | null;
}

/** Reads the categorized history once and returns a function that suggests for any line. */
export function buildSuggester(db: DB, asOf = new Date()) {
  const rows = db
    .prepare(
      `SELECT t.account_id, t.amount, t.date, p.name AS payee, t.memo, s.category_id, s.transfer_account_id
       FROM transactions t
       JOIN splits s ON s.transaction_id = t.id
       LEFT JOIN payees p ON p.id = t.payee_id
       WHERE t.is_investment = 0
         AND (s.category_id IS NOT NULL OR s.transfer_account_id IS NOT NULL)
         AND (SELECT count(*) FROM splits x WHERE x.transaction_id = t.id) = 1`,
    )
    .all() as { account_id: number; amount: number; date: string; payee: string | null; memo: string | null; category_id: number | null; transfer_account_id: number | null }[];

  const now = asOf.getTime();
  const docs: Doc[] = [];
  const df = new Map<string, number>();
  for (const r of rows) {
    const words = tokens(`${r.payee ?? ""} ${r.memo ?? ""}`);
    if (!words.length) continue;
    // Quicken data sometimes carries both; the transfer is what the split really is.
    const key = r.transfer_account_id ? `t${r.transfer_account_id}` : `c${r.category_id}`;
    docs.push({ words, amount: r.amount, account_id: r.account_id, key, ageDays: (now - Date.parse(r.date)) / 86_400_000 });
    for (const w of words) df.set(w, (df.get(w) ?? 0) + 1);
  }
  const idf = (w: string) => Math.log(1 + docs.length / ((df.get(w) ?? 0) + 1));
  const vocab = [...df.keys()];
  const byWord = new Map<string, number[]>();
  docs.forEach((d, i) => d.words.forEach((w) => (byWord.get(w) ?? byWord.set(w, []).get(w)!).push(i)));

  const paths = categoryPaths(db);
  const accountNames = new Map((db.prepare("SELECT id, name FROM accounts").all() as { id: number; name: string }[]).map((a) => [a.id, a.name]));
  const label = (key: string) => (key[0] === "t" ? `[${accountNames.get(Number(key.slice(1))) ?? "?"}]` : paths.get(Number(key.slice(1))) ?? "?");

  return function suggest(line: SuggestInput): Suggestion | null {
    const words = tokens(`${line.payee ?? ""} ${line.memo ?? ""}`);
    if (!words.length || !docs.length) return null;
    // Weigh each of the line's words by how rare its closest known word is.
    const weights = words.map((w) => {
      const known = vocab.filter((v) => wordsMatch(w, v));
      return { known, weight: known.length ? Math.max(...known.map(idf)) : 0 };
    });
    // A word never seen before (a branch number, a city) can't point anywhere; it only dilutes a little.
    const strongest = Math.max(...weights.map((x) => x.weight));
    for (const x of weights) if (!x.known.length) x.weight = strongest * UNKNOWN_SHARE;
    const total = weights.reduce((s, x) => s + x.weight, 0);
    if (total <= 0) return null;

    // Coverage of each past document: how much of the line's weight it shares.
    const shared = new Map<number, number>();
    for (const { known, weight } of weights) {
      const hit = new Set<number>();
      for (const v of known) for (const i of byWord.get(v) ?? []) hit.add(i);
      for (const i of hit) shared.set(i, (shared.get(i) ?? 0) + weight);
    }

    const scores = new Map<string, { score: number; n: number; best: number }>();
    let all = 0;
    for (const [i, s] of shared) {
      const d = docs[i];
      const coverage = s / total;
      if (coverage < 0.34) continue;
      // A transfer to the line's own account is the other side of one of its own transfers.
      if (d.key === `t${line.account_id}`) continue;
      const sameSign = Math.sign(d.amount) === Math.sign(line.amount) ? 1 : 0.25;
      const recency = Math.pow(0.5, d.ageDays / 730);
      const sameAmount = line.amount !== 0 && Math.abs(d.amount - line.amount) <= Math.abs(line.amount) * 0.01 ? 1.5 : 1;
      const w = coverage * coverage * sameSign * recency * sameAmount;
      const e = scores.get(d.key) ?? { score: 0, n: 0, best: 0 };
      e.score += w;
      e.n += 1;
      e.best = Math.max(e.best, coverage);
      scores.set(d.key, e);
      all += w;
    }
    let top: [string, { score: number; n: number; best: number }] | null = null;
    for (const entry of scores) if (!top || entry[1].score > top[1].score) top = entry;
    if (!top || all <= 0) return null;
    const share = top[1].score / all;
    const { n, best } = top[1];
    const confidence = share >= 0.7 && best >= 0.75 && n >= 2 ? "high" : share > 0.5 && best >= 0.5 ? "medium" : null;
    if (!confidence) return null;
    const key = top[0];
    return {
      category_id: key[0] === "c" ? Number(key.slice(1)) : null,
      transfer_account_id: key[0] === "t" ? Number(key.slice(1)) : null,
      label: label(key),
      confidence,
      evidence: n,
    };
  };
}

// ---------------------------------------------------------------------------
// The "uncategorized" queue
// ---------------------------------------------------------------------------

/** Transactions with a split that has neither a category nor a transfer. Reconcile adjustments are left out on purpose. */
const UNCATEGORIZED = `t.is_investment = 0
  AND EXISTS (SELECT 1 FROM splits s WHERE s.transaction_id = t.id AND s.category_id IS NULL AND s.transfer_account_id IS NULL)
  AND t.id NOT IN (SELECT adjustment_id FROM reconciliations WHERE adjustment_id IS NOT NULL)`;

/** For badges: just how many there are, without working out suggestions. */
export function countUncategorized(db: DB) {
  return { count: (db.prepare(`SELECT count(*) AS n FROM transactions t WHERE ${UNCATEGORIZED}`).get() as { n: number }).n };
}

export function listUncategorized(db: DB) {
  const rows = db
    .prepare(
      `SELECT t.id, t.account_id, a.name AS account_name, t.date, t.amount, p.name AS payee, t.memo, t.status,
              (SELECT count(*) FROM splits x WHERE x.transaction_id = t.id) AS split_count
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       LEFT JOIN payees p ON p.id = t.payee_id
       WHERE ${UNCATEGORIZED}
       ORDER BY t.date DESC, t.id DESC`,
    )
    .all() as { id: number; account_id: number; account_name: string; date: string; amount: number; payee: string | null; memo: string | null; status: string; split_count: number }[];
  const suggest = buildSuggester(db);
  return {
    items: rows.map((r) => ({ ...r, suggestion: r.split_count === 1 ? suggest(r) : null })),
  };
}

export const categorizeInput = z.object({
  items: z
    .array(
      z
        .object({
          id: z.number().int().positive(),
          category_id: z.number().int().positive().nullish(),
          transfer_account_id: z.number().int().positive().nullish(),
        })
        .refine((i) => !!i.category_id !== !!i.transfer_account_id, "give either a category or a transfer account"),
    )
    .min(1)
    .max(500),
});

/** Sets the category (or transfer) of single-split transactions, all or nothing. */
export function categorizeMany(db: DB, input: z.infer<typeof categorizeInput>) {
  return db.transaction(() => {
    for (const item of input.items) {
      const tx = getTransaction(db, item.id);
      if (!tx) throw new HttpError(404, `transaction ${item.id} not found`);
      if (tx.is_investment || tx.splits.length !== 1) throw new HttpError(400, `transaction ${item.id} must have exactly one split`);
      if (item.transfer_account_id === tx.account_id) throw new HttpError(400, `transaction ${item.id} cannot transfer to its own account`);
      const s = tx.splits[0];
      updateTransaction(db, tx.id, {
        account_id: tx.account_id,
        date: tx.date,
        payee: tx.payee,
        memo: tx.memo,
        check_number: tx.check_number,
        status: tx.status,
        client_id: tx.client_id,
        splits: [{ amount: s.amount, memo: s.memo, category_id: item.category_id ?? null, transfer_account_id: item.transfer_account_id ?? null }],
      });
    }
    return { updated: input.items.length };
  })();
}
