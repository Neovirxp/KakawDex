import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { openDb } from "../src/db.js";

const TOKEN = "test-token-0123456789abcdef";

let dir = "";
function setup() {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "kakawdex-web-"));
  fs.writeFileSync(path.join(dir, "index.html"), "<html>app</html>");
  fs.mkdirSync(path.join(dir, "_expo", "static"), { recursive: true });
  fs.writeFileSync(path.join(dir, "_expo", "static", "entry.js"), "console.log(1)");
  return buildApp(openDb(":memory:"), { token: TOKEN, corsOrigins: [], webDir: dir });
}

describe("web app", () => {
  it("serves the build publicly and index.html for app routes navigated to in a browser", async () => {
    const app = setup();
    const html = "text/html,application/xhtml+xml";
    expect((await app.inject({ url: "/_expo/static/entry.js" })).body).toBe("console.log(1)");
    const page = await app.inject({ url: "/accounts", headers: { accept: html } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toBe("<html>app</html>");
    expect((await app.inject({ url: "/account/3?name=x", headers: { accept: html } })).body).toBe("<html>app</html>");
  });

  it("serves files added after start (a rebuild needs no restart)", async () => {
    const app = setup();
    fs.writeFileSync(path.join(dir, "_expo", "static", "entry-new.js"), "v2");
    expect((await app.inject({ url: "/_expo/static/entry-new.js" })).body).toBe("v2");
    expect((await app.inject({ url: "/_expo/static/missing.js" })).statusCode).not.toBe(200);
  });

  it("keeps the data behind the token", async () => {
    const app = setup();
    expect((await app.inject({ url: "/accounts" })).statusCode).toBe(401);
    expect((await app.inject({ url: "/accounts", headers: { accept: "*/*" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/accounts", headers: { accept: "text/html" }, payload: {} })).statusCode).toBe(401);
    expect((await app.inject({ url: "/index.html/../../etc/passwd" })).statusCode).not.toBe(200);
    expect((await app.inject({ url: "/%2e%2e/%2e%2e/etc/passwd" })).statusCode).not.toBe(200);
    expect((await app.inject({ url: "/..%2fpackage.json" })).body).not.toContain("kakawdex");
    const api = await app.inject({ url: "/accounts", headers: { accept: "text/html", authorization: `Bearer ${TOKEN}` } });
    expect(api.statusCode).toBe(200);
    expect(api.json()).toHaveProperty("accounts");
  });
});
