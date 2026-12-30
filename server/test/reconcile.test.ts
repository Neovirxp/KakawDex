import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { openDb } from "../src/db.js";

const TOKEN = "test-token-0123456789abcdef";
let call: (m: string, u: string, p?: unknown) => Promise<{ status: number; body: any }>;
let db: ReturnType<typeof openDb>;
let bank: number;
let card: number;
const tx = async (account: number, date: string, amount: number, status = "uncleared") =>
  (await call("POST", "/transactions", { account_id: account, date, payee: "X", status, splits: [{ amount }] })).body.id as number;
const statusOf = (id: number) => (db.prepare("SELECT status FROM transactions WHERE id = ?").get(id) as { status: string }).status;

beforeEach(async () => {
  db = openDb(":memory:");
  const app = buildApp(db, { token: TOKEN, corsOrigins: [] });
  call = async (method, url, payload) => {
    const r = await app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${TOKEN}` } });
    return { status: r.statusCode, body: r.body ? r.json() : null };
  };
  // Opening balance is stored as reconciled, like Quicken.
  bank = (await call("POST", "/accounts", { name: "Bank", kind: "bank", opening_balance: 100000, opening_date: "2027-01-01" })).body.id;
  card = (await call("POST", "/accounts", { name: "Card", kind: "credit" })).body.id;
});

describe("reconcile", () => {
  it("lists what belongs on the statement and the balances it starts from", async () => {
    const a = await tx(bank, "2027-01-05", -20000);
    const b = await tx(bank, "2027-01-20", 5000, "cleared");
    const late = await tx(bank, "2027-02-02", -3000);
    const lateCleared = await tx(bank, "2027-02-03", -1000, "cleared");
    const r = (await call("GET", `/accounts/${bank}/reconcile?through=2027-01-31`)).body;
    expect(r.reconciled_balance).toBe(100000);
    expect(r.cleared_balance).toBe(104000);
    expect(r.last).toBeNull();
    expect(r.items.map((i: any) => i.id)).toEqual([a, b, lateCleared]);
    expect(r.items.map((i: any) => i.id)).not.toContain(late);
  });

  it("reconciles only cleared transactions when the balance matches, and remembers the statement", async () => {
    const a = await tx(bank, "2027-01-05", -20000, "cleared");
    const b = await tx(bank, "2027-01-20", 5000);
    const other = await tx(card, "2027-01-06", -700, "cleared");
    const done = await call("POST", `/accounts/${bank}/reconcile`, { statement_date: "2027-01-31", ending_balance: 80000 });
    expect(done).toEqual({ status: 200, body: { reconciled_count: 1, adjustment_id: null, adjustment: 0 } });
    expect(statusOf(a)).toBe("reconciled");
    expect(statusOf(b)).toBe("uncleared");
    expect(statusOf(other)).toBe("cleared"); // another account is untouched
    const r = (await call("GET", `/accounts/${bank}/reconcile`)).body;
    expect(r.reconciled_balance).toBe(80000);
    expect(r.last).toMatchObject({ statement_date: "2027-01-31", ending_balance: 80000 });
    expect(r.items.map((i: any) => i.id)).toEqual([b]);
  });

  it("refuses a mismatch and changes nothing, unless asked to book an adjustment", async () => {
    const a = await tx(card, "2027-01-06", -70000, "cleared");
    const off = await call("POST", `/accounts/${card}/reconcile`, { statement_date: "2027-01-31", ending_balance: -70250 });
    expect(off.status).toBe(409);
    expect(statusOf(a)).toBe("cleared");
    expect(db.prepare("SELECT count(*) AS n FROM reconciliations").get()).toEqual({ n: 0 });

    const adj = await call("POST", `/accounts/${card}/reconcile`, { statement_date: "2027-01-31", ending_balance: -70250, adjust: true });
    expect(adj.status).toBe(200);
    expect(adj.body).toMatchObject({ reconciled_count: 2, adjustment: -250 });
    const booked = (await call("GET", `/transactions/${adj.body.adjustment_id}`)).body;
    expect(booked).toMatchObject({ account_id: card, date: "2027-01-31", amount: -250, status: "reconciled", payee: "Balance Adjustment" });
    expect((await call("GET", `/accounts/${card}/reconcile`)).body.reconciled_balance).toBe(-70250);
  });

  it("marks many at once within one account, never touching reconciled ones", async () => {
    const a = await tx(bank, "2027-01-05", -100);
    const b = await tx(bank, "2027-01-06", -200, "reconciled");
    const c = await tx(card, "2027-01-07", -300);
    const r = await call("POST", `/accounts/${bank}/status`, { ids: [a, b, c], status: "cleared" });
    expect(r.body).toEqual({ changed: 1 });
    expect([statusOf(a), statusOf(b), statusOf(c)]).toEqual(["cleared", "reconciled", "uncleared"]);
    expect((await call("POST", `/accounts/${bank}/status`, { ids: [a], status: "reconciled" })).status).toBe(400);
  });

  it("validates input", async () => {
    expect((await call("POST", `/accounts/999/reconcile`, { statement_date: "2027-01-31", ending_balance: 0 })).status).toBe(400);
    expect((await call("POST", `/accounts/${bank}/reconcile`, { statement_date: "31/01/2027", ending_balance: 0 })).status).toBe(400);
    expect((await call("POST", `/accounts/${bank}/reconcile`, { statement_date: "2027-01-31", ending_balance: 1.5 })).status).toBe(400);
  });
});
