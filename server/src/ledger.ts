import { z } from "zod";
import type { DB } from "./db.js";
import { today } from "./db.js";

// ---------------------------------------------------------------------------
// Validation schemas (amounts are integer cents everywhere)
// ---------------------------------------------------------------------------

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");
const cents = z.number().int().refine((n) => Math.abs(n) <= 1e13, "amount out of range");
const optText = z.string().trim().max(1000).nullish().transform((s) => (s ? s : null));

export const splitInput = z
  .object({
    amount: cents,
    category_id: z.number().int().positive().nullish(),
    transfer_account_id: z.number().int().positive().nullish(),
    memo: optText,
  })
  .refine((s) => !(s.category_id && s.transfer_account_id), "a split is either a category or a transfer, not both");

export const transactionInput = z.object({
  account_id: z.number().int().positive(),
  date: isoDate,
  payee: z.string().trim().max(200).nullish(),
  memo: optText,
  check_number: z.string().trim().max(40).nullish().transform((s) => (s ? s : null)),
  status: z.enum(["uncleared", "cleared", "reconciled"]).default("uncleared"),
  client_id: z.string().trim().min(8).max(64).nullish(),
  splits: z.array(splitInput).min(1).max(100),
});
export type TransactionInput = z.infer<typeof transactionInput>;

export const accountInput = z.object({
  name: z.string().trim().min(1).max(100),
  kind: z.enum(["bank", "cash", "credit", "asset", "liability", "investment"]),
  active: z.boolean().default(true),
  notes: optText,
  opening_balance: cents.default(0),
  opening_date: isoDate.optional(),
});
export const accountPatch = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  kind: z.enum(["bank", "cash", "credit", "asset", "liability", "investment"]).optional(),
  active: z.boolean().optional(),
  notes: optText.optional(),
  sort_order: z.number().int().optional(),
  /** The account a card's cashback/rewards balance is tracked in; null to clear. */
  rewards_account_id: z.number().int().positive().nullable().optional(),
});

export const categoryInput = z.object({
  name: z.string().trim().min(1).max(100),
  type: z.enum(["income", "expense"]),
  parent_id: z.number().int().positive().nullish(),
});

export const categoryPatch = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  parent_id: z.number().int().positive().nullable().optional(),
  active: z.boolean().optional(),
});
export const mergeInput = z.object({ into_id: z.number().int().positive() });

export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

export function categoryPaths(db: DB): Map<number, string> {
  const rows = db.prepare("SELECT id, name, parent_id FROM categories").all() as {
    id: number;
    name: string;
    parent_id: number | null;
  }[];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out = new Map<number, string>();
  const pathOf = (id: number, depth = 0): string => {
    const r = byId.get(id)!;
    if (r.parent_id == null || depth > 10) return r.name;
    return `${pathOf(r.parent_id, depth + 1)}:${r.name}`;
  };
  for (const r of rows) out.set(r.id, pathOf(r.id));
  return out;
}

function transferCategoryId(db: DB): number | null {
  const r = db.prepare("SELECT id FROM categories WHERE type = 'transfer' ORDER BY id LIMIT 1").get() as
    | { id: number }
    | undefined;
  return r?.id ?? null;
}

export function requireAccount(db: DB, id: number) {
  const a = db.prepare("SELECT id, name FROM accounts WHERE id = ?").get(id) as { id: number; name: string } | undefined;
  if (!a) throw new HttpError(400, `account ${id} does not exist`);
  return a;
}

export function resolvePayee(db: DB, name: string | null | undefined): number | null {
  if (!name) return null;
  const found = db.prepare("SELECT id FROM payees WHERE name = ? COLLATE NOCASE").get(name) as { id: number } | undefined;
  if (found) return found.id;
  return Number(db.prepare("INSERT INTO payees(name) VALUES (?)").run(name).lastInsertRowid);
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

export function listAccounts(db: DB, asOf = today()) {
  return db
    .prepare(
      `SELECT a.id, a.name, a.kind, a.active, a.notes, a.sort_order, a.rewards_account_id,
              coalesce((SELECT sum(amount) FROM transactions t WHERE t.account_id = a.id AND t.date <= @asOf), 0) AS cash_balance,
              coalesce((SELECT sum(amount) FROM transactions t WHERE t.account_id = a.id AND t.date > @asOf), 0) AS future_amount,
              coalesce((SELECT sum(round(units * price * 100)) FROM holdings h WHERE h.account_id = a.id), 0) AS holdings_value,
              (SELECT count(*) FROM transactions t WHERE t.account_id = a.id) AS transaction_count
       FROM accounts a ORDER BY a.active DESC, a.sort_order, a.name COLLATE NOCASE`,
    )
    .all({ asOf })
    .map((r: any) => ({
      ...r,
      active: !!r.active,
      // What Quicken shows in its sidebar: today's cash plus holdings at their last price.
      balance: r.cash_balance + r.holdings_value,
    }));
}

export function createAccount(db: DB, input: z.infer<typeof accountInput>) {
  return db.transaction(() => {
    if (db.prepare("SELECT 1 FROM accounts WHERE name = ? COLLATE NOCASE").get(input.name)) {
      throw new HttpError(409, `an account named "${input.name}" already exists`);
    }
    const order = (db.prepare("SELECT coalesce(max(sort_order), -1) + 1 AS n FROM accounts").get() as { n: number }).n;
    const id = Number(
      db
        .prepare("INSERT INTO accounts(name, kind, active, notes, sort_order) VALUES (?,?,?,?,?)")
        .run(input.name, input.kind, input.active ? 1 : 0, input.notes, order).lastInsertRowid,
    );
    if (input.opening_balance !== 0) {
      createTransactionInner(db, {
        account_id: id,
        date: input.opening_date ?? today(),
        payee: "Opening Balance",
        memo: null,
        check_number: null,
        status: "reconciled",
        splits: [{ amount: input.opening_balance, category_id: null, transfer_account_id: null, memo: null }],
      });
    }
    return listAccounts(db).find((a) => a.id === id)!;
  })();
}

export function updateAccount(db: DB, id: number, patch: z.infer<typeof accountPatch>) {
  requireAccount(db, id);
  if (patch.rewards_account_id != null) {
    if (patch.rewards_account_id === id) throw new HttpError(400, "an account can't track its own rewards");
    requireAccount(db, patch.rewards_account_id);
  }
  const sets: string[] = [];
  const vals: unknown[] = [];
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    sets.push(`${k} = ?`);
    vals.push(typeof v === "boolean" ? (v ? 1 : 0) : v);
  }
  if (sets.length) {
    try {
      db.prepare(`UPDATE accounts SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ?`).run(...vals, id);
    } catch (e: any) {
      if (String(e.message).includes("UNIQUE")) throw new HttpError(409, "an account with that name already exists");
      throw e;
    }
  }
  return listAccounts(db).find((a) => a.id === id)!;
}

// ---------------------------------------------------------------------------
// Categories & payees
// ---------------------------------------------------------------------------

/** Tree order: compare level by level, so "Auto:Gas" stays with "Auto" instead of after "Auto & Transport". */
function comparePaths(a: string, b: string) {
  const x = a.split(":");
  const y = b.split(":");
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const c = x[i].localeCompare(y[i], undefined, { sensitivity: "base" });
    if (c) return c;
  }
  return x.length - y.length;
}

export function listCategories(db: DB) {
  const paths = categoryPaths(db);
  return (
    db
      .prepare(
        `SELECT c.id, c.name, c.parent_id, c.type, c.active,
                (SELECT count(*) FROM splits s WHERE s.category_id = c.id) AS usage_count
         FROM categories c`,
      )
      .all() as any[]
  )
    .map((c) => ({ ...c, active: !!c.active, path: paths.get(c.id)! }))
    .sort((a, b) => comparePaths(a.path, b.path));
}

export function createCategory(db: DB, input: z.infer<typeof categoryInput>) {
  if (input.parent_id) {
    const p = db.prepare("SELECT type FROM categories WHERE id = ?").get(input.parent_id) as { type: string } | undefined;
    if (!p) throw new HttpError(400, `parent category ${input.parent_id} does not exist`);
    if (p.type !== input.type) throw new HttpError(400, `a ${input.type} category cannot sit under a ${p.type} category`);
  }
  const dup = db
    .prepare("SELECT 1 FROM categories WHERE name = ? COLLATE NOCASE AND parent_id IS ?")
    .get(input.name, input.parent_id ?? null);
  if (dup) throw new HttpError(409, "that category already exists");
  const id = Number(
    db
      .prepare("INSERT INTO categories(name, type, parent_id) VALUES (?,?,?)")
      .run(input.name, input.type, input.parent_id ?? null).lastInsertRowid,
  );
  return listCategories(db).find((c) => c.id === id)!;
}

function getCategoryRow(db: DB, id: number) {
  const c = db.prepare("SELECT id, name, parent_id, type FROM categories WHERE id = ?").get(id) as
    | { id: number; name: string; parent_id: number | null; type: string }
    | undefined;
  if (!c) throw new HttpError(404, `category ${id} not found`);
  return c;
}

/** ids of a category and everything nested under it */
function subtreeIds(db: DB, id: number): Set<number> {
  const rows = db
    .prepare("WITH RECURSIVE sub(id) AS (SELECT ? UNION ALL SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id) SELECT id FROM sub")
    .all(id) as { id: number }[];
  return new Set(rows.map((r) => r.id));
}

export function updateCategory(db: DB, id: number, patch: z.infer<typeof categoryPatch>) {
  return db.transaction(() => {
    const c = getCategoryRow(db, id);
    if (c.type === "transfer") throw new HttpError(400, "the transfer category is managed by KakawDex");
    const parentId = patch.parent_id === undefined ? c.parent_id : patch.parent_id;
    if (patch.parent_id !== undefined && patch.parent_id !== null) {
      const p = getCategoryRow(db, patch.parent_id);
      if (p.type !== c.type) throw new HttpError(400, `a ${c.type} category cannot sit under a ${p.type} category`);
      if (subtreeIds(db, id).has(p.id)) throw new HttpError(400, "a category cannot be moved under itself");
    }
    const name = patch.name ?? c.name;
    const dup = db
      .prepare("SELECT 1 FROM categories WHERE name = ? COLLATE NOCASE AND parent_id IS ? AND id <> ?")
      .get(name, parentId, id);
    if (dup) throw new HttpError(409, "a category with that name already exists there");
    db.prepare("UPDATE categories SET name = ?, parent_id = ?, active = coalesce(?, active) WHERE id = ?").run(
      name,
      parentId,
      patch.active === undefined ? null : patch.active ? 1 : 0,
      id,
    );
    return listCategories(db).find((x) => x.id === id)!;
  })();
}

/**
 * Moves every split (and subcategory) of `id` into `into_id`, then deletes `id`.
 * Returns how many splits were recategorized.
 */
export function mergeCategory(db: DB, id: number, intoId: number) {
  return db.transaction(() => {
    if (id === intoId) throw new HttpError(400, "cannot merge a category into itself");
    const from = getCategoryRow(db, id);
    const into = getCategoryRow(db, intoId);
    if (from.type === "transfer" || into.type === "transfer") throw new HttpError(400, "the transfer category cannot be merged");
    if (from.type !== into.type) throw new HttpError(400, `cannot merge a ${from.type} category into a ${into.type} category`);
    if (subtreeIds(db, id).has(intoId)) throw new HttpError(400, "cannot merge a category into one of its own subcategories");
    const moved = db.prepare("UPDATE splits SET category_id = ? WHERE category_id = ?").run(intoId, id).changes;
    // A budget on the merged category moves to the target unless the target already has its own.
    db.prepare("UPDATE OR IGNORE budgets SET category_id = ? WHERE category_id = ?").run(intoId, id);
    // Children move under the target; a same-named child there absorbs them instead.
    for (const child of db.prepare("SELECT id, name FROM categories WHERE parent_id = ?").all(id) as { id: number; name: string }[]) {
      const clash = db.prepare("SELECT id FROM categories WHERE parent_id = ? AND name = ? COLLATE NOCASE").get(intoId, child.name) as
        | { id: number }
        | undefined;
      if (clash) mergeCategory(db, child.id, clash.id);
      else db.prepare("UPDATE categories SET parent_id = ? WHERE id = ?").run(intoId, child.id);
    }
    db.prepare("DELETE FROM categories WHERE id = ?").run(id);
    return { merged_into: intoId, splits_moved: moved };
  })();
}

/** Accounts can only be deleted while empty; otherwise hide them. */
export function deleteAccount(db: DB, id: number) {
  requireAccount(db, id);
  const used =
    (db.prepare("SELECT count(*) AS n FROM transactions WHERE account_id = ?").get(id) as { n: number }).n +
    (db.prepare("SELECT count(*) AS n FROM splits WHERE transfer_account_id = ?").get(id) as { n: number }).n +
    (db.prepare("SELECT count(*) AS n FROM holdings WHERE account_id = ?").get(id) as { n: number }).n;
  if (used) throw new HttpError(409, "this account has transactions; hide it instead");
  db.prepare("DELETE FROM accounts WHERE id = ?").run(id);
}

export function listPayees(db: DB, q?: string, limit = 50) {
  const rows = db
    .prepare(
      `SELECT p.id, p.name, count(t.id) AS usage_count, max(t.date) AS last_used
       FROM payees p LEFT JOIN transactions t ON t.payee_id = p.id
       WHERE (@q IS NULL OR p.name LIKE '%' || @q || '%')
       GROUP BY p.id ORDER BY last_used DESC NULLS LAST, p.name LIMIT @limit`,
    )
    .all({ q: q || null, limit }) as any[];
  // Like Quicken's memorized payees: suggest what was used last time with this payee.
  const last = db.prepare(
    `SELECT t.amount, s.category_id, s.transfer_account_id, (SELECT count(*) FROM splits x WHERE x.transaction_id = t.id) AS n
     FROM transactions t JOIN splits s ON s.transaction_id = t.id
     WHERE t.payee_id = ? ORDER BY t.date DESC, t.id DESC, s.sequence LIMIT 1`,
  );
  const paths = categoryPaths(db);
  return rows.map((p) => {
    const l = p.usage_count ? (last.get(p.id) as any) : undefined;
    const single = l && l.n === 1;
    return {
      ...p,
      last_amount: l?.amount ?? null,
      last_category_id: single && !l.transfer_account_id ? l.category_id : null,
      last_category: single && !l.transfer_account_id && l.category_id ? paths.get(l.category_id) ?? null : null,
      last_transfer_account_id: single ? l.transfer_account_id : null,
    };
  });
}

// ---------------------------------------------------------------------------
// Transactions
// ---------------------------------------------------------------------------

export function getTransaction(db: DB, id: number) {
  const tx = db
    .prepare(
      `SELECT t.id, t.account_id, a.name AS account_name, t.date, t.amount, t.payee_id, p.name AS payee,
              t.memo, t.check_number, t.status, t.is_investment, t.security, t.units, t.client_id,
              t.created_at, t.updated_at
       FROM transactions t JOIN accounts a ON a.id = t.account_id LEFT JOIN payees p ON p.id = t.payee_id
       WHERE t.id = ?`,
    )
    .get(id) as any;
  if (!tx) return null;
  const paths = categoryPaths(db);
  const splits = (
    db
      .prepare(
        `SELECT s.id, s.amount, s.category_id, s.transfer_account_id, ta.name AS transfer_account_name,
                s.linked_split_id, ls.transaction_id AS linked_transaction_id, s.memo
         FROM splits s LEFT JOIN accounts ta ON ta.id = s.transfer_account_id
         LEFT JOIN splits ls ON ls.id = s.linked_split_id
         WHERE s.transaction_id = ? ORDER BY s.sequence, s.id`,
      )
      .all(id) as any[]
  ).map((s) => ({
    ...s,
    category: s.transfer_account_id ? null : s.category_id ? paths.get(s.category_id) ?? null : null,
  }));
  return { ...tx, is_investment: !!tx.is_investment, splits };
}

export interface ListFilters {
  account_id?: number;
  from?: string;
  to?: string;
  q?: string;
  category_id?: number;
  payee_id?: number;
  status?: string;
  limit?: number;
  sort?: TransactionSort;
  /** opaque: "YYYY-MM-DD_id" for date sorts, "o<offset>" for the others */
  cursor?: string;
}

export const TRANSACTION_SORTS = ["date_desc", "date_asc", "amount_desc", "amount_asc", "payee_asc"] as const;
export type TransactionSort = (typeof TRANSACTION_SORTS)[number];

const SORT_SQL: Record<TransactionSort, string> = {
  date_desc: "t.date DESC, t.id DESC",
  date_asc: "t.date ASC, t.id ASC",
  amount_desc: "t.amount DESC, t.date DESC, t.id DESC",
  amount_asc: "t.amount ASC, t.date DESC, t.id DESC",
  payee_asc: "coalesce(p.name, '') = '' ASC, p.name COLLATE NOCASE ASC, t.date DESC, t.id DESC",
};

export function listTransactions(db: DB, f: ListFilters) {
  const limit = Math.min(Math.max(f.limit ?? 100, 1), 500);
  const where: string[] = [];
  const params: Record<string, unknown> = { limit };
  if (f.account_id) {
    where.push("t.account_id = @account_id");
    params.account_id = f.account_id;
  }
  if (f.from) (where.push("t.date >= @from"), (params.from = f.from));
  if (f.to) (where.push("t.date <= @to"), (params.to = f.to));
  if (f.status) (where.push("t.status = @status"), (params.status = f.status));
  if (f.payee_id) (where.push("t.payee_id = @payee_id"), (params.payee_id = f.payee_id));
  if (f.q) {
    where.push(
      "(p.name LIKE @q OR t.memo LIKE @q OR t.check_number LIKE @q OR EXISTS (SELECT 1 FROM splits sq WHERE sq.transaction_id = t.id AND sq.memo LIKE @q))",
    );
    params.q = `%${f.q}%`;
  }
  if (f.category_id) {
    // include subcategories
    where.push(`EXISTS (SELECT 1 FROM splits sc WHERE sc.transaction_id = t.id AND sc.category_id IN (
      WITH RECURSIVE sub(id) AS (SELECT @category_id UNION ALL SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id)
      SELECT id FROM sub))`);
    params.category_id = f.category_id;
  }
  const sort = f.sort ?? "date_desc";
  const byDate = sort === "date_desc" || sort === "date_asc";
  let offset = 0;
  if (f.cursor) {
    // Date orders page by key (stable while you add transactions); the others by offset.
    const key = /^(\d{4}-\d{2}-\d{2})_(\d+)$/.exec(f.cursor);
    const off = /^o(\d+)$/.exec(f.cursor);
    if (byDate && key) {
      where.push(sort === "date_desc" ? "(t.date < @bdate OR (t.date = @bdate AND t.id < @bid))" : "(t.date > @bdate OR (t.date = @bdate AND t.id > @bid))");
      params.bdate = key[1];
      params.bid = Number(key[2]);
    } else if (!byDate && off) offset = Number(off[1]);
    else throw new HttpError(400, "cursor does not match the sort order");
  }
  params.offset = offset;
  // Running balance only makes sense inside a single account's register.
  const running = f.account_id
    ? "(SELECT sum(amount) FROM transactions r WHERE r.account_id = t.account_id AND (r.date < t.date OR (r.date = t.date AND r.id <= t.id)))"
    : "NULL";
  // With a category filter, how much of each transaction falls in that category (splits can mix several).
  const categoryAmount = f.category_id
    ? `(SELECT sum(sm.amount) FROM splits sm WHERE sm.transaction_id = t.id AND sm.category_id IN (
         WITH RECURSIVE sub(id) AS (SELECT @category_id UNION ALL SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id)
         SELECT id FROM sub))`
    : "NULL";
  const rows = db
    .prepare(
      `SELECT t.id, t.account_id, a.name AS account_name, t.date, t.amount, p.name AS payee, t.memo,
              t.check_number, t.status, t.is_investment, ${running} AS running_balance, ${categoryAmount} AS category_amount,
              (SELECT count(*) FROM splits s WHERE s.transaction_id = t.id) AS split_count,
              (SELECT s.category_id FROM splits s WHERE s.transaction_id = t.id ORDER BY s.sequence, s.id LIMIT 1) AS first_category_id,
              (SELECT ta.name FROM splits s JOIN accounts ta ON ta.id = s.transfer_account_id
                 WHERE s.transaction_id = t.id ORDER BY s.sequence, s.id LIMIT 1) AS first_transfer_account
       FROM transactions t JOIN accounts a ON a.id = t.account_id LEFT JOIN payees p ON p.id = t.payee_id
       ${where.length ? "WHERE " + where.join(" AND ") : ""}
       ORDER BY ${SORT_SQL[sort]} LIMIT @limit OFFSET @offset`,
    )
    .all(params) as any[];
  const paths = categoryPaths(db);
  const items = rows.map(({ first_category_id, first_transfer_account, split_count, ...r }) => ({
    ...r,
    is_investment: !!r.is_investment,
    split_count,
    // One-line label for the register: "Food & Dining:Restaurants", "[Savings]" or "— Split —"
    category_label:
      split_count > 1
        ? "— Split —"
        : first_transfer_account
          ? `[${first_transfer_account}]`
          : first_category_id
            ? paths.get(first_category_id) ?? null
            : null,
  }));
  const last = items[items.length - 1];
  const next = items.length === limit && last ? (byDate ? `${last.date}_${last.id}` : `o${offset + limit}`) : null;
  return { items, next_cursor: next };
}

function insertSplitsWithMirrors(db: DB, txId: number, input: TransactionInput, payeeId: number | null) {
  const transferCat = transferCategoryId(db);
  const insSplit = db.prepare(
    `INSERT INTO splits(transaction_id, category_id, amount, memo, transfer_account_id, sequence)
     VALUES (?,?,?,?,?,?)`,
  );
  input.splits.forEach((s, i) => {
    if (s.transfer_account_id) {
      if (s.transfer_account_id === input.account_id) throw new HttpError(400, "cannot transfer to the same account");
      requireAccount(db, s.transfer_account_id);
    } else if (s.category_id) {
      if (!db.prepare("SELECT 1 FROM categories WHERE id = ?").get(s.category_id)) {
        throw new HttpError(400, `category ${s.category_id} does not exist`);
      }
    }
    const splitId = Number(
      insSplit.run(txId, s.transfer_account_id ? transferCat : s.category_id ?? null, s.amount, s.memo, s.transfer_account_id ?? null, i)
        .lastInsertRowid,
    );
    if (s.transfer_account_id) {
      // The other side of a transfer is its own transaction in the other account.
      const mirrorTx = Number(
        db
          .prepare(
            `INSERT INTO transactions(account_id, date, amount, payee_id, memo, status) VALUES (?,?,?,?,?, 'uncleared')`,
          )
          .run(s.transfer_account_id, input.date, -s.amount, payeeId, s.memo ?? input.memo).lastInsertRowid,
      );
      const mirrorSplit = Number(
        db
          .prepare(
            `INSERT INTO splits(transaction_id, category_id, amount, memo, transfer_account_id, linked_split_id, sequence)
             VALUES (?,?,?,?,?,?,0)`,
          )
          .run(mirrorTx, transferCat, -s.amount, s.memo, input.account_id, splitId).lastInsertRowid,
      );
      db.prepare("UPDATE splits SET linked_split_id = ? WHERE id = ?").run(mirrorSplit, splitId);
    }
  });
}

/** Removes the other side of every transfer in this transaction. */
function removeMirrors(db: DB, txId: number) {
  const linked = db
    .prepare("SELECT id, linked_split_id FROM splits WHERE transaction_id = ? AND linked_split_id IS NOT NULL")
    .all(txId) as { id: number; linked_split_id: number }[];
  for (const { id, linked_split_id } of linked) {
    const other = db.prepare("SELECT transaction_id FROM splits WHERE id = ?").get(linked_split_id) as
      | { transaction_id: number }
      | undefined;
    db.prepare("UPDATE splits SET linked_split_id = NULL WHERE id IN (?, ?)").run(id, linked_split_id);
    if (!other) continue;
    db.prepare("DELETE FROM splits WHERE id = ?").run(linked_split_id);
    const left = (db.prepare("SELECT count(*) AS n, coalesce(sum(amount),0) AS total FROM splits WHERE transaction_id = ?").get(
      other.transaction_id,
    ) as { n: number; total: number });
    if (left.n === 0) db.prepare("DELETE FROM transactions WHERE id = ?").run(other.transaction_id);
    else
      db.prepare("UPDATE transactions SET amount = ?, updated_at = datetime('now') WHERE id = ?").run(
        left.total,
        other.transaction_id,
      );
  }
}

export function createTransactionInner(db: DB, input: TransactionInput): number {
  requireAccount(db, input.account_id);
  const payeeId = resolvePayee(db, input.payee);
  const amount = input.splits.reduce((sum, s) => sum + s.amount, 0);
  const txId = Number(
    db
      .prepare(
        `INSERT INTO transactions(account_id, date, amount, payee_id, memo, check_number, status, client_id)
         VALUES (?,?,?,?,?,?,?,?)`,
      )
      .run(input.account_id, input.date, amount, payeeId, input.memo, input.check_number, input.status, input.client_id ?? null)
      .lastInsertRowid,
  );
  insertSplitsWithMirrors(db, txId, input, payeeId);
  return txId;
}

/** Creates a transaction. Repeating a request with the same client_id returns the original (offline retries). */
export function createTransaction(db: DB, input: TransactionInput): { created: boolean; transaction: any } {
  return db.transaction(() => {
    if (input.client_id) {
      const existing = db.prepare("SELECT id FROM transactions WHERE client_id = ?").get(input.client_id) as
        | { id: number }
        | undefined;
      if (existing) return { created: false, transaction: getTransaction(db, existing.id) };
    }
    return { created: true, transaction: getTransaction(db, createTransactionInner(db, input)) };
  })();
}

export function updateTransaction(db: DB, id: number, input: TransactionInput) {
  return db.transaction(() => {
    const current = db.prepare("SELECT id, client_id FROM transactions WHERE id = ?").get(id) as
      | { id: number; client_id: string | null }
      | undefined;
    if (!current) throw new HttpError(404, "transaction not found");
    requireAccount(db, input.account_id);
    removeMirrors(db, id);
    db.prepare("DELETE FROM splits WHERE transaction_id = ?").run(id);
    const payeeId = resolvePayee(db, input.payee);
    const amount = input.splits.reduce((sum, s) => sum + s.amount, 0);
    db.prepare(
      `UPDATE transactions SET account_id = ?, date = ?, amount = ?, payee_id = ?, memo = ?, check_number = ?,
              status = ?, updated_at = datetime('now') WHERE id = ?`,
    ).run(input.account_id, input.date, amount, payeeId, input.memo, input.check_number, input.status, id);
    insertSplitsWithMirrors(db, id, input, payeeId);
    return getTransaction(db, id);
  })();
}

export function setTransactionStatus(db: DB, id: number, status: "uncleared" | "cleared" | "reconciled") {
  const r = db.prepare("UPDATE transactions SET status = ?, updated_at = datetime('now') WHERE id = ?").run(status, id);
  if (r.changes === 0) throw new HttpError(404, "transaction not found");
  return getTransaction(db, id);
}

export function deleteTransaction(db: DB, id: number) {
  db.transaction(() => {
    if (!db.prepare("SELECT 1 FROM transactions WHERE id = ?").get(id)) throw new HttpError(404, "transaction not found");
    removeMirrors(db, id);
    db.prepare("DELETE FROM transactions WHERE id = ?").run(id);
  })();
}
