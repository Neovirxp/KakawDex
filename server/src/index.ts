import "./node-check.js";
import { buildApp } from "./app.js";
import { scheduleBackups } from "./backup.js";
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";

const config = loadConfig();
const db = openDb(config.dbPath);
const app = buildApp(db, config, { logger: true });

const stopBackups = scheduleBackups(db, config.backup, app.log);

const shutdown = async () => {
  stopBackups();
  await app.close();
  db.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await app.listen({ host: config.host, port: config.port });
app.log.info(`KakawDex using database ${config.dbPath}`);
app.log.info(config.backup.dir ? `Backups: ${config.backup.dir} (every ${config.backup.everyHours} h, keeping ${config.backup.keep})` : "Backups are off (set KAKAWDEX_BACKUP_DIR)");
