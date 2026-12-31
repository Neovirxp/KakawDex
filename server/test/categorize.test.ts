import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { tokens } from "../src/categorize.js";
import { openDb } from "../src/db.js";

const TOKEN = "test-token-0123456789abcdef";

function setup() {
  const db = openDb(":memory:");
  const app = buildApp(db, { token: TOKEN, corsOrigins: [] });
  const call = async (method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${TOKEN}` } });
    return { status: res.statusCode, body: res.body ? res.json() : null };
  };
  const cat = (name: string) => (db.prepare("SELECT id FROM categories WHERE name = ?").get(name) as { id: number }).id;
  return { db, call, cat };
}

let ctx: ReturnType<typeof setup>;
let card: number;
let parent: number;
let n = 0;

const add = (account: number, memo: string, amount: number, split: { category_id?: number; transfer_account_id?: number } = {}, date = "2026-06-01") =>
  ctx.call("POST", "/transactions", { account_id: account, date, memo, client_id: `test-${++n}-xxxxxxxx`, splits: [{ amount, ...split }] });

beforeEach(async () => {
  ctx = setup();
  card = (await ctx.call("POST", "/accounts", { name: "Card", kind: "credit" })).body.id;
  parent = (await ctx.call("POST", "/accounts", { name: "Parent", kind: "bank" })).body.id;
});

describe("tokens", () => {
  it("drops digits, accents, punctuation and filler words", () => {
    expect(tokens("SORIANA886 Puebla III")).toEqual(["soriana", "puebla", "iii"]);
    expect(tokens("MERCADOPAGO *Café de la Esquina")).toEqual(["mercadopago", "cafe", "esquina"]);
  });
});

describe("suggestions", () => {
  it("suggests from past memos, prefers transfers, and leaves unclear lines alone", async () => {
    const groceries = ctx.cat("Groceries");
    const internet = ctx.cat("Internet");
    for (let i = 0; i < 3; i++) await add(card, "Amazon", -10_000 - i, { category_id: groceries });
    await add(card, "Amazon gift", -5_000, { category_id: ctx.cat("Clothing") });
    for (let i = 0; i < 3; i++) await add(card, "Megacable", -45_000, { category_id: internet });
    for (let i = 0; i < 3; i++) await add(card, "Phone company", -44_900, { transfer_account_id: parent });
    // Something said once one way and once another: no clear answer.
    await add(card, "Corner shop", -1_000, { category_id: groceries });
    await add(card, "Corner shop", -1_000, { category_id: internet });

    const fresh = {
      amazon: (await add(card, "AMAZONCOM INC AMZN", -22_500)).body.id,
      cable: (await add(card, "MEGACABLE CR MIT", -45_000)).body.id,
      phone: (await add(card, "PHONE COMPANY RECURR 3", -44_900)).body.id,
      shop: (await add(card, "CORNER SHOP 12", -900)).body.id,
      unknown: (await add(card, "ZZYZX TRADING", -900)).body.id,
    };
    const { body } = await ctx.call("GET", "/transactions/uncategorized");
    const by = Object.fromEntries(body.items.map((i: any) => [i.id, i.suggestion]));
    expect(by[fresh.amazon]).toMatchObject({ category_id: groceries, transfer_account_id: null });
    expect(by[fresh.cable]).toMatchObject({ category_id: internet, label: "Bills & Utilities:Internet" });
    // The phone bill is paid for someone else: a transfer, not the "Transfer" category the split also carries.
    expect(by[fresh.phone]).toMatchObject({ category_id: null, transfer_account_id: parent, label: "[Parent]" });
    expect(by[fresh.shop]).toBeNull();
    expect(by[fresh.unknown]).toBeNull();
    // The other side of those transfers lives in Parent and points back at Card: never suggest it for Card itself.
    // A refund on Card reads like those mirrors (same words, same sign), but a transfer from Card to Card is impossible.
    const refund = (await add(card, "PHONE COMPANY", 44_900)).body.id;
    const again = await ctx.call("GET", "/transactions/uncategorized");
    expect(again.body.items.find((i: any) => i.id === refund).suggestion?.transfer_account_id).not.toBe(card);
  });

  it("leaves reconcile adjustments out of the queue", async () => {
    await ctx.call("POST", `/accounts/${card}/reconcile`, { statement_date: "2026-06-30", ending_balance: -1_234, adjust: true });
    await add(card, "Something", -500);
    const { body } = await ctx.call("GET", "/transactions/uncategorized");
    expect(body.items.map((i: any) => i.memo)).toEqual(["Something"]);
    expect((await ctx.call("GET", "/transactions/uncategorized/count")).body).toEqual({ count: 1 });
  });
});

describe("categorize", () => {
  it("sets categories and transfers in one go, and refuses the whole batch on a bad item", async () => {
    const a = (await add(card, "One", -1_000)).body.id;
    const b = (await add(card, "Two", -2_000)).body.id;
    const groceries = ctx.cat("Groceries");

    const bad = await ctx.call("POST", "/transactions/categorize", { items: [{ id: a, category_id: groceries }, { id: b, transfer_account_id: card }] });
    expect(bad.status).toBe(400);
    expect((await ctx.call("GET", `/transactions/${a}`)).body.splits[0].category_id).toBeNull();

    const ok = await ctx.call("POST", "/transactions/categorize", { items: [{ id: a, category_id: groceries }, { id: b, transfer_account_id: parent }] });
    expect(ok.body).toEqual({ updated: 2 });
    expect((await ctx.call("GET", `/transactions/${a}`)).body.splits[0].category).toBe("Food & Dining:Groceries");
    const tb = (await ctx.call("GET", `/transactions/${b}`)).body;
    expect(tb.splits[0].transfer_account_id).toBe(parent);
    expect(tb.memo).toBe("Two");
    const accounts = Object.fromEntries((await ctx.call("GET", "/accounts")).body.accounts.map((x: any) => [x.name, x.balance]));
    expect(accounts.Parent).toBe(2_000);
    expect((await ctx.call("GET", "/transactions/uncategorized")).body.items).toEqual([]);

    expect((await ctx.call("POST", "/transactions/categorize", { items: [{ id: a, category_id: groceries, transfer_account_id: parent }] })).status).toBe(400);
  });

  it("refuses split transactions", async () => {
    const tx = (await ctx.call("POST", "/transactions", {
      account_id: card, date: "2026-06-01", splits: [{ amount: -1_000 }, { amount: -2_000, category_id: ctx.cat("Groceries") }],
    })).body.id;
    expect((await ctx.call("POST", "/transactions/categorize", { items: [{ id: tx, category_id: ctx.cat("Clothing") }] })).status).toBe(400);
    const item = (await ctx.call("GET", "/transactions/uncategorized")).body.items.find((i: any) => i.id === tx);
    expect(item).toMatchObject({ split_count: 2, suggestion: null });
  });
});
