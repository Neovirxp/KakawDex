import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { REPO_ROOT } from "./config.js";

export type DB = Database.Database;

const SCHEMA = path.join(REPO_ROOT, "db", "schema.sql");
const SEED_CATEGORIES = path.join(REPO_ROOT, "db", "seed-categories.sql");

/**
 * Opens the database. A missing file (or ":memory:") is created with the schema and the
 * default categories; an existing file (e.g. from the Quicken importer) is opened as is.
 */
export function openDb(dbPath: string): DB {
  const isNew = dbPath === ":memory:" || !fs.existsSync(dbPath);
  if (isNew && dbPath !== ":memory:") fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  if (isNew) {
    db.exec(fs.readFileSync(SCHEMA, "utf8"));
    db.exec(fs.readFileSync(SEED_CATEGORIES, "utf8"));
    db.prepare("INSERT INTO meta(key, value) VALUES ('schema_version', '1'), ('created_at', datetime('now'))").run();
  }
  migrate(db);
  return db;
}

/** Forward-only schema upgrades for databases created by older versions. */
const SCHEDULES_DDL = `
CREATE TABLE IF NOT EXISTS schedules (
  id          INTEGER PRIMARY KEY,
  account_id  INTEGER NOT NULL REFERENCES accounts(id),
  payee_id    INTEGER REFERENCES payees(id),
  memo        TEXT,
  amount      INTEGER NOT NULL,             -- cents, = sum of splits
  splits      TEXT NOT NULL,                -- JSON [{amount, category_id, transfer_account_id, memo}]
  frequency   TEXT NOT NULL CHECK (frequency IN ('weekly','biweekly','semimonthly','monthly','quarterly','yearly')),
  next_date   TEXT NOT NULL,                -- YYYY-MM-DD of the next reminder
  anchor_day  INTEGER NOT NULL,             -- day of month it was set for, so the 31st survives short months
  end_date    TEXT,                         -- last allowed date (inclusive), NULL = no end
  active      INTEGER NOT NULL DEFAULT 1,
  quicken_pk  INTEGER,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_schedules_next ON schedules(active, next_date);
`;

const BUDGETS_DDL = `
CREATE TABLE IF NOT EXISTS budgets (
  category_id INTEGER PRIMARY KEY REFERENCES categories(id) ON DELETE CASCADE,
  amount      INTEGER NOT NULL CHECK (amount > 0),  -- cents per month, same every month (no rollover)
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

const RECONCILIATIONS_DDL = `
CREATE TABLE IF NOT EXISTS reconciliations (
  id              INTEGER PRIMARY KEY,
  account_id      INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  statement_date  TEXT NOT NULL,              -- YYYY-MM-DD, the statement's ending date
  ending_balance  INTEGER NOT NULL,           -- cents, as the account shows it (credit cards negative)
  adjustment_id   INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
  reconciled_count INTEGER NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reconciliations_account ON reconciliations(account_id, statement_date);
`;

const SAVED_REPORTS_DDL = `
CREATE TABLE IF NOT EXISTS saved_reports (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  definition  TEXT NOT NULL,                  -- JSON, see customReportDefinition in custom-reports.ts
  source      TEXT UNIQUE,                    -- e.g. "quicken:743" for an imported report; NULL if made here
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

function migrate(db: DB) {
  db.exec(SAVED_REPORTS_DDL);
  db.exec(SCHEDULES_DDL);
  db.exec(BUDGETS_DDL);
  db.exec(RECONCILIATIONS_DDL);
  const acctCols = db.prepare("PRAGMA table_info(accounts)").all() as { name: string }[];
  if (!acctCols.some((c) => c.name === "rewards_account_id")) {
    // Where a card's cashback/rewards balance is tracked (e.g. a "cash" account), so statement imports can book it.
    db.exec("ALTER TABLE accounts ADD COLUMN rewards_account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL");
  }
  const cols = db.prepare("PRAGMA table_info(transactions)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "client_id")) {
    db.exec("ALTER TABLE transactions ADD COLUMN client_id TEXT");
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_client_id ON transactions(client_id)");
  }
}

/** Today's date (YYYY-MM-DD) in the server's local time zone. */
export function today(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
