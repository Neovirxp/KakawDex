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
function migrate(db: DB) {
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
