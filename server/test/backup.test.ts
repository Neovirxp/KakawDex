import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { backupNow } from "../src/backup.js";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db.js";

const TOKEN = "test-token-0123456789abcdef";
let dir: string;
let db: ReturnType<typeof openDb>;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "kakawdex-backup-"));
  db = openDb(path.join(dir, "live.db"));
  const acct = db.prepare("INSERT INTO accounts (name, kind) VALUES ('Cash', 'cash')").run().lastInsertRowid;
  for (let i = 0; i < 25; i++) db.prepare("INSERT INTO transactions (account_id, date, amount) VALUES (?, '2026-01-01', ?)").run(acct, -i);
});
afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const out = () => path.join(dir, "backups");
const ours = () => fs.readdirSync(out()).sort();

describe("backupNow", () => {
  it("writes a checked, complete copy and leaves no temporary file", async () => {
    const r = await backupNow(db, { dir: out(), keep: 30, everyHours: 24 }, new Date(2026, 11, 30, 9));
    expect(r.file).toBe("kakawdex-2026-12-30.db");
    expect(r.transactions).toBe(25);
    expect(ours()).toEqual(["kakawdex-2026-12-30.db"]);
    const copy = new Database(path.join(out(), r.file), { readonly: true });
    expect((copy.prepare("SELECT count(*) n, sum(amount) s FROM transactions").get() as any)).toEqual({ n: 25, s: -300 });
    expect(copy.pragma("journal_mode", { simple: true })).toBe("delete"); // one file, nothing beside it
    copy.close();
  });

  it("keeps one file per day and prunes only its own old files", async () => {
    fs.mkdirSync(out(), { recursive: true });
    fs.writeFileSync(path.join(out(), "notes.txt"), "keep me");
    fs.writeFileSync(path.join(out(), "kakawdex-manual-copy.db"), "keep me too");
    const cfg = { dir: out(), keep: 3, everyHours: 24 };
    for (const day of [1, 2, 3, 4, 5]) await backupNow(db, cfg, new Date(2026, 0, day, 8));
    await backupNow(db, cfg, new Date(2026, 0, 5, 20)); // same day again: replaces, doesn't add
    expect(ours()).toEqual(["kakawdex-2026-01-03.db", "kakawdex-2026-01-04.db", "kakawdex-2026-01-05.db", "kakawdex-manual-copy.db", "notes.txt"]);
  });

  it("includes changes made since the previous backup", async () => {
    const cfg = { dir: out(), keep: 30, everyHours: 24 };
    await backupNow(db, cfg, new Date(2026, 0, 1));
    db.prepare("INSERT INTO transactions (account_id, date, amount) VALUES (1, '2026-01-02', -999)").run();
    const r = await backupNow(db, cfg, new Date(2026, 0, 2));
    expect(r.transactions).toBe(26);
  });
});

describe("backup endpoints", () => {
  const call = async (app: ReturnType<typeof buildApp>, method: "GET" | "POST") => {
    const r = await app.inject({ method, url: "/backup", headers: { authorization: `Bearer ${TOKEN}` } });
    return { status: r.statusCode, body: r.json() };
  };

  it("reports backups as off and refuses to run when no folder is set", async () => {
    const app = buildApp(db, { token: TOKEN, corsOrigins: [] });
    expect((await call(app, "GET")).body).toMatchObject({ enabled: false, last: null });
    expect((await call(app, "POST")).status).toBe(409);
  });

  it("runs a backup on request and reports the latest one without exposing the full path", async () => {
    const app = buildApp(db, { token: TOKEN, corsOrigins: [], backup: { dir: out(), keep: 30, everyHours: 24 } });
    const made = await call(app, "POST");
    expect(made.status).toBe(200);
    expect(made.body.transactions).toBe(25);
    const status = (await call(app, "GET")).body;
    expect(status).toMatchObject({ enabled: true, folder: "backups", count: 1, last: { file: made.body.file } });
    expect(JSON.stringify(status)).not.toContain(dir);
  });

  it("needs the token", async () => {
    const app = buildApp(db, { token: TOKEN, corsOrigins: [], backup: { dir: out(), keep: 30, everyHours: 24 } });
    expect((await app.inject({ method: "POST", url: "/backup" })).statusCode).toBe(401);
  });
});

describe("config", () => {
  it("expands ~ in the backup folder and validates the numbers", () => {
    const base = { KAKAWDEX_TOKEN: TOKEN };
    expect(loadConfig({ ...base, KAKAWDEX_BACKUP_DIR: "~/Dropbox/KakawDex Backups" }).backup.dir).toBe(path.join(os.homedir(), "Dropbox/KakawDex Backups"));
    expect(loadConfig(base).backup.dir).toBeNull();
    expect(() => loadConfig({ ...base, KAKAWDEX_BACKUP_KEEP: "0" })).toThrow();
  });
});
