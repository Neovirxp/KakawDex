import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "..", "..");

export interface Config {
  host: string;
  port: number;
  token: string;
  dbPath: string;
  corsOrigins: string[];
  /** Folder with the app's web build (npm run build:web); served at / when it exists. */
  webDir: string | null;
  backup: { dir: string | null; keep: number; everyHours: number };
}

/** Reads configuration from environment variables (see server/.env.example). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const token = env.KAKAWDEX_TOKEN ?? "";
  if (token.length < 24) {
    throw new Error(
      "KAKAWDEX_TOKEN must be set to a random secret of at least 24 characters. Generate one with `npm run token`.",
    );
  }
  const port = Number(env.KAKAWDEX_PORT ?? 4600);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`KAKAWDEX_PORT is not a valid port: ${env.KAKAWDEX_PORT}`);
  }
  const keep = Number(env.KAKAWDEX_BACKUP_KEEP ?? 30);
  const everyHours = Number(env.KAKAWDEX_BACKUP_HOURS ?? 24);
  if (!Number.isInteger(keep) || keep < 1) throw new Error(`KAKAWDEX_BACKUP_KEEP must be a whole number ≥ 1: ${env.KAKAWDEX_BACKUP_KEEP}`);
  if (!(everyHours > 0)) throw new Error(`KAKAWDEX_BACKUP_HOURS must be greater than 0: ${env.KAKAWDEX_BACKUP_HOURS}`);
  const backupDir = env.KAKAWDEX_BACKUP_DIR?.trim();
  return {
    // Default to loopback: exposing the server is an explicit choice (e.g. your Tailscale IP).
    host: env.KAKAWDEX_HOST ?? "127.0.0.1",
    port,
    token,
    dbPath: path.resolve(REPO_ROOT, env.KAKAWDEX_DB ?? "data/kakawdex.db"),
    corsOrigins: (env.KAKAWDEX_CORS_ORIGINS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    webDir: env.KAKAWDEX_WEB_DIR === "" ? null : path.resolve(REPO_ROOT, env.KAKAWDEX_WEB_DIR ?? "app/dist"),
    backup: {
      // "~/..." is allowed so the folder can point into Dropbox without hard-coding a home path.
      dir: backupDir ? path.resolve(REPO_ROOT, backupDir.replace(/^~(?=$|\/)/, os.homedir())) : null,
      keep,
      everyHours,
    },
  };
}
