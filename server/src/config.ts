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
  };
}
