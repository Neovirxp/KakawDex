// `npm run backup`: one backup now, using the same settings as the server.
import "./node-check.js";
import { backupNow } from "./backup.js";
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";

const config = loadConfig();
if (!config.backup.dir) {
  console.error("Set KAKAWDEX_BACKUP_DIR in server/.env first (for example ~/Library/CloudStorage/Dropbox/KakawDex Backups).");
  process.exit(1);
}
const db = openDb(config.dbPath);
try {
  const r = await backupNow(db, config.backup);
  console.log(`Saved ${r.file} in ${config.backup.dir}: ${r.transactions} transactions, ${(r.bytes / 1e6).toFixed(1)} MB.`);
  if (r.removed.length) console.log(`Removed old backups: ${r.removed.join(", ")}`);
} finally {
  db.close();
}
