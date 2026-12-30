import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import type { DB } from "./db.js";

export interface BackupConfig {
  /** folder for backups (e.g. inside Dropbox); backups are off when unset */
  dir: string | null;
  /** how many daily files to keep */
  keep: number;
  /** how often the running server makes one */
  everyHours: number;
}

export interface BackupFile {
  file: string;
  at: string;
  bytes: number;
}

const NAME = /^kakawdex-(\d{4}-\d{2}-\d{2})\.db$/;

function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function countTransactions(db: Database.Database) {
  return (db.prepare("SELECT count(*) AS n FROM transactions").get() as { n: number }).n;
}

/**
 * Copies the live database with SQLite's online backup (safe while the server is writing), checks the copy,
 * then moves it into place. One file per day: a second backup the same day replaces that day's file.
 * The copy is written under a temporary name first so a synced folder never uploads a half-written file.
 */
export async function backupNow(db: DB, cfg: BackupConfig, now = new Date()): Promise<BackupFile & { transactions: number; removed: string[] }> {
  if (!cfg.dir) throw new Error("backups are not configured (set KAKAWDEX_BACKUP_DIR)");
  fs.mkdirSync(cfg.dir, { recursive: true });
  const file = `kakawdex-${localDate(now)}.db`;
  const final = path.join(cfg.dir, file);
  const tmp = path.join(cfg.dir, `.${file}.partial`);
  fs.rmSync(tmp, { force: true });
  try {
    await db.backup(tmp);
    const copy = new Database(tmp, { fileMustExist: true });
    let transactions: number;
    try {
      // The copy inherits WAL mode; switch it to a single self-contained file so no -wal/-shm siblings
      // appear next to it (or get synced) and it opens anywhere as-is.
      copy.pragma("journal_mode = DELETE");
      const check = copy.pragma("quick_check", { simple: true });
      if (check !== "ok") throw new Error(`backup failed its integrity check: ${String(check)}`);
      transactions = countTransactions(copy);
    } finally {
      copy.close();
    }
    const live = countTransactions(db);
    if (transactions !== live) throw new Error(`backup has ${transactions} transactions but the database has ${live}`);
    fs.renameSync(tmp, final);
    const removed = prune(cfg.dir, cfg.keep);
    return { file, at: now.toISOString(), bytes: fs.statSync(final).size, transactions, removed };
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  } finally {
    for (const ext of ["-wal", "-shm", "-journal"]) fs.rmSync(tmp + ext, { force: true });
  }
}

/** Deletes the oldest daily backups beyond `keep`. Only touches files named like ours. */
function prune(dir: string, keep: number): string[] {
  const files = fs
    .readdirSync(dir)
    .filter((f) => NAME.test(f))
    .sort();
  const old = files.slice(0, Math.max(0, files.length - keep));
  for (const f of old) fs.rmSync(path.join(dir, f));
  return old;
}

export function listBackups(dir: string | null): BackupFile[] {
  if (!dir || !fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => NAME.test(f))
    .sort()
    .reverse()
    .map((f) => {
      const st = fs.statSync(path.join(dir, f));
      return { file: f, at: st.mtime.toISOString(), bytes: st.size };
    });
}

/** Runs a backup soon after start and then every `everyHours`. Returns a stop function. */
export function scheduleBackups(db: DB, cfg: BackupConfig, log: { info: (m: string) => void; error: (m: string) => void }) {
  if (!cfg.dir) return () => {};
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const r = await backupNow(db, cfg);
      log.info(`backup ${r.file}: ${r.transactions} transactions, ${(r.bytes / 1e6).toFixed(1)} MB${r.removed.length ? `, removed ${r.removed.join(", ")}` : ""}`);
    } catch (e) {
      log.error(`backup failed: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  const first = setTimeout(run, 10_000);
  const every = setInterval(run, cfg.everyHours * 3_600_000);
  first.unref();
  every.unref();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}
