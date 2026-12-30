import { z } from "zod";
import type { DB } from "./db.js";
import { createTransactionInner, HttpError, requireAccount } from "./ledger.js";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const reconcileQuery = z.object({ through: isoDate.optional() });

export const finishInput = z.object({
  statement_date: isoDate,
  ending_balance: z.number().int().min(-1e13).max(1e13),
  /** Book the difference as a cleared "Balance Adjustment" instead of refusing. */
  adjust: z.boolean().default(false),
});

export const bulkStatusInput = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(10000),
  status: z.enum(["uncleared", "cleared"]),
});

/** Marks or unmarks many transactions of one account at once (the reconcile screen's "mark all"). Reconciled ones are left alone. */
export function setStatuses(db: DB, accountId: number, input: z.infer<typeof bulkStatusInput>) {
  requireAccount(db, accountId);
  const stmt = db.prepare(
    "UPDATE transactions SET status = ?, updated_at = datetime('now') WHERE id = ? AND account_id = ? AND status != 'reconciled' AND status != ?",
  );
  const changed = db.transaction(() => input.ids.reduce((n, id) => n + stmt.run(input.status, id, accountId, input.status).changes, 0))();
  return { changed };
}

const sumWhere = (db: DB, accountId: number, statuses: string[]) =>
  (
    db
      .prepare(`SELECT coalesce(sum(amount), 0) AS n FROM transactions WHERE account_id = ? AND status IN (${statuses.map(() => "?").join(",")})`)
      .get(accountId, ...statuses) as { n: number }
  ).n;

/**
 * Everything the reconcile screen needs. Items are the transactions not yet reconciled that belong on a
 * statement ending `through`: anything dated on or before it, plus later ones already marked cleared
 * (they count toward the cleared balance, so hiding them would make the difference unexplainable).
 */
export function reconcileState(db: DB, accountId: number, through?: string) {
  const account = requireAccount(db, accountId);
  const last =
    (db
      .prepare("SELECT statement_date, ending_balance, created_at FROM reconciliations WHERE account_id = ? ORDER BY statement_date DESC, id DESC LIMIT 1")
      .get(accountId) as { statement_date: string; ending_balance: number; created_at: string } | undefined) ?? null;
  const items = db
    .prepare(
      `SELECT t.id, t.date, t.amount, t.status, t.check_number, t.memo, p.name AS payee
       FROM transactions t LEFT JOIN payees p ON p.id = t.payee_id
       WHERE t.account_id = @id AND t.status != 'reconciled' AND (@through IS NULL OR t.date <= @through OR t.status = 'cleared')
       ORDER BY t.date, t.id`,
    )
    .all({ id: accountId, through: through ?? null });
  return {
    account,
    last,
    /** Opening balance of the next statement: what has already been reconciled. */
    reconciled_balance: sumWhere(db, accountId, ["reconciled"]),
    cleared_balance: sumWhere(db, accountId, ["reconciled", "cleared"]),
    items,
  };
}

/** Marks every cleared transaction of the account as reconciled, once the cleared balance matches the statement. */
export function finishReconcile(db: DB, accountId: number, input: z.infer<typeof finishInput>) {
  return db.transaction(() => {
    requireAccount(db, accountId);
    const difference = input.ending_balance - sumWhere(db, accountId, ["reconciled", "cleared"]);
    let adjustmentId: number | null = null;
    if (difference !== 0) {
      if (!input.adjust) throw new HttpError(409, `cleared balance is off by ${difference} cents`);
      adjustmentId = createTransactionInner(db, {
        account_id: accountId,
        date: input.statement_date,
        payee: "Balance Adjustment",
        memo: null,
        check_number: null,
        status: "cleared",
        splits: [{ amount: difference, category_id: null, transfer_account_id: null, memo: null }],
      });
    }
    const count = db
      .prepare("UPDATE transactions SET status = 'reconciled', updated_at = datetime('now') WHERE account_id = ? AND status = 'cleared'")
      .run(accountId).changes;
    db.prepare("INSERT INTO reconciliations(account_id, statement_date, ending_balance, adjustment_id, reconciled_count) VALUES (?,?,?,?,?)").run(
      accountId,
      input.statement_date,
      input.ending_balance,
      adjustmentId,
      count,
    );
    return { reconciled_count: count, adjustment_id: adjustmentId, adjustment: difference };
  })();
}
