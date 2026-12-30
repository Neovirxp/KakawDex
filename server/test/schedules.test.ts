import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { openDb, today } from "../src/db.js";
import { nextOccurrence } from "../src/schedules.js";

const TOKEN = "test-token-0123456789abcdef";
let call: (m: string, u: string, p?: unknown) => Promise<{ status: number; body: any }>;
let db: ReturnType<typeof openDb>;
let checking: number;
let savings: number;
const cat = (name: string) => (db.prepare("SELECT id FROM categories WHERE name = ?").get(name) as { id: number }).id;

beforeEach(async () => {
  db = openDb(":memory:");
  const app = buildApp(db, { token: TOKEN, corsOrigins: [] });
  call = async (method, url, payload) => {
    const r = await app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${TOKEN}` } });
    return { status: r.statusCode, body: r.body ? r.json() : null };
  };
  checking = (await call("POST", "/accounts", { name: "Checking", kind: "bank" })).body.id;
  savings = (await call("POST", "/accounts", { name: "Savings", kind: "bank" })).body.id;
});

describe("nextOccurrence", () => {
  it("keeps the day of month through short months", () => {
    expect(nextOccurrence("2026-01-31", "monthly", 31)).toBe("2026-02-28");
    expect(nextOccurrence("2026-02-28", "monthly", 31)).toBe("2026-03-31");
    expect(nextOccurrence("2026-11-30", "monthly", 30)).toBe("2026-12-30");
    expect(nextOccurrence("2026-12-15", "monthly", 15)).toBe("2027-01-15");
    expect(nextOccurrence("2026-11-30", "quarterly", 30)).toBe("2027-02-28");
    expect(nextOccurrence("2028-02-29", "yearly", 29)).toBe("2029-02-28");
    expect(nextOccurrence("2031-02-28", "yearly", 29)).toBe("2032-02-29");
  });
  it("counts weeks across month and year ends", () => {
    expect(nextOccurrence("2026-12-28", "weekly", 28)).toBe("2027-01-04");
    expect(nextOccurrence("2026-12-20", "biweekly", 20)).toBe("2027-01-03");
  });
  it("runs a quincena on the 15th and the last day of the month", () => {
    expect(nextOccurrence("2026-02-01", "semimonthly", 1)).toBe("2026-02-15");
    expect(nextOccurrence("2026-02-15", "semimonthly", 15)).toBe("2026-02-28");
    expect(nextOccurrence("2026-02-28", "semimonthly", 28)).toBe("2026-03-15");
    expect(nextOccurrence("2026-12-31", "semimonthly", 31)).toBe("2027-01-15");
  });
});

describe("schedules", () => {
  const rent = () => ({ account_id: checking, payee: "Landlord", memo: "Rent", frequency: "monthly", next_date: "2026-01-31", splits: [{ amount: -1_000_000, category_id: cat("Rent") }] });

  it("creates, lists with labels and status, updates and deletes", async () => {
    const made = await call("POST", "/schedules", rent());
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ payee: "Landlord", amount: -1_000_000, category_label: "Home:Rent", frequency: "monthly", active: true, status: "overdue" });
    const upd = await call("PUT", `/schedules/${made.body.id}`, { ...rent(), next_date: "2099-01-01", splits: [{ amount: -600, category_id: cat("Rent") }, { amount: -400, transfer_account_id: savings }] });
    expect(upd.body).toMatchObject({ amount: -1_000, category_label: "— Split —", status: "upcoming" });
    expect(upd.body.splits[1]).toMatchObject({ transfer_account_name: "Savings" });
    expect((await call("GET", "/schedules")).body.schedules).toHaveLength(1);
    expect((await call("DELETE", `/schedules/${made.body.id}`)).status).toBe(204);
    expect((await call("GET", "/schedules")).body.schedules).toHaveLength(0);
  });

  it("marks a reminder due today", async () => {
    const r = await call("POST", "/schedules", { ...rent(), next_date: today() });
    expect(r.body).toMatchObject({ status: "due", days_until: 0 });
  });

  it("rejects bad input", async () => {
    expect((await call("POST", "/schedules", { ...rent(), splits: [{ amount: -5, transfer_account_id: checking }] })).status).toBe(400);
    expect((await call("POST", "/schedules", { ...rent(), splits: [{ amount: -5, category_id: 999_999 }] })).status).toBe(400);
    expect((await call("POST", "/schedules", { ...rent(), end_date: "2025-01-01" })).status).toBe(400);
    expect((await call("POST", "/schedules", { ...rent(), frequency: "daily" })).status).toBe(400);
  });

  it("entering records the transaction on the due date and moves to the next one", async () => {
    const s = (await call("POST", "/schedules", { ...rent(), splits: [{ amount: -600, category_id: cat("Rent") }, { amount: -400, transfer_account_id: savings }] })).body;
    const r = await call("POST", `/schedules/${s.id}/enter`, {});
    expect(r.status).toBe(201);
    expect(r.body.transaction).toMatchObject({ account_id: checking, date: "2026-01-31", amount: -1_000, payee: "Landlord", memo: "Rent" });
    expect(r.body.schedule.next_date).toBe("2026-02-28");
    // the transfer line produced its mirror in savings
    const mirror = (await call("GET", `/transactions?account_id=${savings}`)).body.items;
    expect(mirror.map((t: any) => t.amount)).toEqual([400]);
    const r2 = await call("POST", `/schedules/${s.id}/enter`, {});
    expect(r2.body.schedule.next_date).toBe("2026-03-31"); // back to the 31st
  });

  it("applies one-time changes without changing the reminder", async () => {
    const s = (await call("POST", "/schedules", rent())).body;
    const r = await call("POST", `/schedules/${s.id}/enter`, { date: "2026-02-02", splits: [{ amount: -1_050_000, category_id: cat("Rent") }] });
    expect(r.body.transaction).toMatchObject({ date: "2026-02-02", amount: -1_050_000 });
    expect(r.body.schedule).toMatchObject({ next_date: "2026-02-28", amount: -1_000_000 }); // advanced from its own date; template unchanged
  });

  it("does not record or advance twice when the same confirmation is retried", async () => {
    const s = (await call("POST", "/schedules", rent())).body;
    const first = await call("POST", `/schedules/${s.id}/enter`, { client_id: "retry-0001-abcd" });
    const again = await call("POST", `/schedules/${s.id}/enter`, { client_id: "retry-0001-abcd" });
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body.created).toBe(false);
    expect(again.body.schedule.next_date).toBe("2026-02-28");
    expect((await call("GET", `/transactions?account_id=${checking}`)).body.items).toHaveLength(1);
  });

  it("skip moves on without a transaction; the end date finishes it", async () => {
    const s = (await call("POST", "/schedules", { ...rent(), next_date: "2026-01-15", end_date: "2026-02-20" })).body;
    const skipped = await call("POST", `/schedules/${s.id}/skip`);
    expect(skipped.body).toMatchObject({ next_date: "2026-02-15", active: true });
    const last = await call("POST", `/schedules/${s.id}/enter`, {});
    expect(last.body.schedule).toMatchObject({ active: false, status: "finished" });
    expect((await call("POST", `/schedules/${s.id}/enter`, {})).status).toBe(409);
    expect((await call("POST", `/schedules/${s.id}/skip`)).status).toBe(409);
    expect((await call("GET", `/transactions?account_id=${checking}`)).body.items).toHaveLength(1);
  });

  it("adds the table to a database created before schedules existed", () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "kakawdex-mig-")), "old.db");
    const old = openDb(file);
    old.exec("DROP TABLE schedules");
    old.close();
    const reopened = openDb(file);
    expect(reopened.prepare("SELECT name FROM sqlite_master WHERE name = 'schedules'").get()).toBeTruthy();
    reopened.close();
  });
});
