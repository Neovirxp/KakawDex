import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { openDb } from "../src/db.js";
import { cleanDescription, matchStatement, parseStatement } from "../src/statement.js";

const TOKEN = "test-token-0123456789abcdef";

/** A one-page PDF that places each piece of text at (x, y), like a bank statement's columns. */
function makePdf(pieces: [number, number, string][]): Buffer {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => "\\" + c);
  const stream = pieces.map(([x, y, s]) => `BT /F1 8 Tf ${x} ${y} Td (${esc(s)}) Tj ET`).join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}

const row = (y: number, op: string, posted: string, desc: string, sign: string, amount: string): [number, number, string][] => [
  [30, y, op],
  [90, y, posted],
  [150, y, desc],
  [480, y, sign],
  [500, y, amount],
];

let call: (m: string, u: string, p?: unknown, type?: string) => Promise<{ status: number; body: any }>;
let db: ReturnType<typeof openDb>;
let card: number;

beforeEach(async () => {
  db = openDb(":memory:");
  const app = buildApp(db, { token: TOKEN, corsOrigins: [] });
  call = async (method, url, payload, type) => {
    const r = await app.inject({
      method: method as any,
      url,
      payload: payload as any,
      headers: { authorization: `Bearer ${TOKEN}`, ...(type ? { "content-type": type } : {}) },
    });
    return { status: r.statusCode, body: r.body ? r.json() : null };
  };
  card = (await call("POST", "/accounts", { name: "Card", kind: "credit" })).body.id;
});

describe("statement parsing", () => {
  it("reads date, balance owed, totals and each kind of line", () => {
    const p = parseStatement([
      "b) Fecha de corte: 10-Jul-2026",
      "a) Periodo: 11-Jun-2026 al 10-Jul-2026",
      "c)Saldo deudor total: 11 $10,002.10",
      "16-Jun-2026 17-Jun-2026 PAGOS INTERBANCARIOS - $1,220.98",
      "13-Jun-2026 15-Jun-2026 ABCD800101XY1 MI SUSHI PUE + $399.30",
      "PAYPAL *PLAYSTATION 5550001111 CA",
      "01-Jun-2026 02-Jun-2026 + $1,640.82",
      "22-Jun-2026 22-Jun-2026 USO DE SALDO HSBC CASHBACK + $42.00",
      "10-oct-2026 12-oct-2026 MERCADO PAGO 012 de 012 + $2,347.17",
      "09-Mar-2026 MERCADO PAGO CIUDAD DE MEX $1,590.94 $1,590.94 $530.31 01 de 03 0.00%",
      "12-sep-2026 MERCADO PAGO MPG 0101019A1 $28,165.60 $2,347.17 $2,347.13 11 de 12 NA",
      "Total cargos + $5,978.23",
      "Total abonos - $1,262.98",
    ]);
    expect(p.statement_date).toBe("2026-07-10");
    expect(p.period_start).toBe("2026-06-11");
    expect(p.ending_balance).toBe(-1000210);
    expect(p.lines.map((l) => [l.date, l.amount, l.kind])).toEqual([
      ["2026-06-16", 122098, "regular"],
      ["2026-06-13", -39930, "regular"],
      ["2026-06-01", -164082, "regular"],
      ["2026-06-22", 4200, "regular"], // cashback is a credit despite its "+"
      ["2026-10-10", -234717, "installment"],
      ["2026-03-09", -159094, "msi_purchase"], // first installment: the purchase at full price; "11 de 12" is skipped
    ]);
    expect(p.lines[2].description).toBe("PAYPAL *PLAYSTATION 5550001111 CA");
    expect(p.totals).toEqual({ charges: 597823, credits: 126298, matches: true });
    expect(parseStatement(["Fecha de corte: 10-Jul-2026", "16-Jun-2026 17-Jun-2026 X + $1.00", "Total cargos + $2.00"]).totals.matches).toBe(false);
  });

  it("cleans tax ids and city codes out of descriptions", () => {
    expect(cleanDescription("ABCD800101XY1 MI SUSHI PUE")).toBe("MI SUSHI");
    expect(cleanDescription("ALLIANZ MEXICO CR XYZ010101AB1MX")).toBe("ALLIANZ MEXICO");
    expect(cleanDescription("MPG 0101019A1 MERPAGO*MELIMAS CIU")).toBe("MERPAGO*MELIMAS");
  });

  it("refuses what isn't a statement", () => {
    expect(() => parseStatement(["hello"])).toThrow(/Fecha de corte/);
    expect(() => parseStatement(["Fecha de corte: 10-Jul-2026"])).toThrow(/movements/);
  });
});

describe("POST /accounts/:id/statement", () => {
  it("reads a PDF and pairs lines with existing transactions, closest date first, each used once", async () => {
    const tx = async (date: string, amount: number) =>
      (await call("POST", "/transactions", { account_id: card, date, payee: "X", splits: [{ amount }] })).body.id as number;
    const far = await tx("2026-06-19", -39930); // same amount, 6 days off
    const near = await tx("2026-06-14", -39930);
    const pay = await tx("2026-06-17", 122098);
    await tx("2026-06-20", -50000); // not on the statement
    const pdf = makePdf([
      [300, 760, "Fecha de corte:"],
      [380, 760, "10-Jul-2026"],
      [300, 740, "Saldo deudor total:"],
      [380, 740, "$ 10,002.10"],
      ...row(700, "16-Jun-2026", "17-Jun-2026", "PAGOS INTERBANCARIOS", "-", "$1,220.98"),
      ...row(690, "13-Jun-2026", "15-Jun-2026", "ABCD800101XY1 MI SUSHI", "+", "$399.30"),
      ...row(680, "18-Jun-2026", "19-Jun-2026", "MI SUSHI", "+", "$399.30"),
      ...row(670, "21-Jun-2026", "22-Jun-2026", "NEW PLACE", "+", "$10.00"),
    ]);
    const r = await call("POST", `/accounts/${card}/statement`, pdf, "application/pdf");
    expect(r.status).toBe(200);
    expect(r.body.statement_date).toBe("2026-07-10");
    expect(r.body.ending_balance).toBe(-1000210);
    expect(r.body.lines.map((l: any) => [l.payee, l.match?.id ?? null])).toEqual([
      ["PAGOS INTERBANCARIOS", pay],
      ["MI SUSHI", near],
      ["MI SUSHI", far],
      ["NEW PLACE", null],
    ]);
    // nothing changed
    expect((db.prepare("SELECT count(*) AS n FROM transactions WHERE status != 'uncleared'").get() as any).n).toBe(0);
  });

  it("pairs a purchase with the cashback that paid for it and finds it in the cashback account", async () => {
    const wallet = (await call("POST", "/accounts", { name: "Card Cash", kind: "bank" })).body.id;
    const recorded = (await call("POST", "/transactions", { account_id: wallet, date: "2026-06-20", payee: "Tacos", splits: [{ amount: -4200 }] })).body.id;
    const m = matchStatement(db, card, parseStatement([
      "Fecha de corte: 10-Jul-2026",
      "20-Jun-2026 22-Jun-2026 TACOS EL PASTOR + $42.00",
      "22-Jun-2026 22-Jun-2026 USO DE SALDO HSBC CASHBACK + $42.00",
      "23-Jun-2026 23-Jun-2026 OTHER TACOS + $42.00", // after the cashback: paid with the card
      "01-Jun-2026 02-Jun-2026 OLD PLACE + $99.00", // more than a week before its cashback
      "15-Jun-2026 15-Jun-2026 USO DE SALDO HSBC CASHBACK + $99.00",
    ]));
    expect(m.lines.map((l) => [l.payee, l.amount, l.kind, l.elsewhere?.id ?? null])).toEqual([
      ["TACOS EL PASTOR", -4200, "cashback", recorded],
      ["USO DE SALDO HSBC CASHBACK", 4200, "cashback", null],
      ["OTHER TACOS", -4200, "regular", null],
      ["OLD PLACE", -9900, "regular", null],
      ["USO DE SALDO HSBC CASHBACK", 9900, "regular", null],
    ]);
    expect(m.lines[0].elsewhere).toMatchObject({ account: "Card Cash", date: "2026-06-20", payee: "Tacos" });
  });

  it("suggests a category for lines not yet in the account, from how their description was categorized before", async () => {
    const internet = (db.prepare("SELECT id FROM categories WHERE name = 'Internet'").get() as { id: number }).id;
    for (const date of ["2026-04-04", "2026-05-04"]) {
      await call("POST", "/transactions", { account_id: card, date, memo: "Megacable", splits: [{ amount: -45000, category_id: internet }] });
    }
    const m = matchStatement(db, card, parseStatement([
      "Fecha de corte: 10-Jul-2026",
      "04-Jun-2026 05-Jun-2026 MEGACABLE CR MIT + $450.00",
      "04-Jun-2026 05-Jun-2026 MEGACABLE CR MIT + $451.00",
    ]));
    expect(m.lines.map((l) => [l.match?.id ?? null, l.suggestion?.category_id ?? null])).toEqual([
      [null, internet],
      [null, internet],
    ]);
    await call("POST", "/transactions", { account_id: card, date: "2026-06-04", memo: "cable", splits: [{ amount: -45000 }] });
    const again = matchStatement(db, card, parseStatement([
      "Fecha de corte: 10-Jul-2026",
      "04-Jun-2026 05-Jun-2026 MEGACABLE CR MIT + $450.00",
    ]));
    expect(again.lines[0].match).not.toBeNull();
    expect(again.lines[0].suggestion).toBeNull();
  });

  it("reads the rewards box and books it to the card's rewards account, or where its cashback purchases are", async () => {
    const rows = [
      "Fecha de corte: 10-Dic-2026",
      "SALDO HSBC 2NOW INICIAL 418.58",
      "SALDO HSBC 2NOW GENERADO 824.93",
      "SALDO HSBC 2NOW UTILIZADO - 697.00",
      "SALDO HSBC 2NOW VENCIDO 1.50",
      "SALDO HSBC 2NOW FINAL 546.51",
      "21-Nov-2026 23-Nov-2026 LA ZARZA + $432.00",
      "23-Nov-2026 23-Nov-2026 USO DE SALDO HSBC CASHBACK + $432.00",
    ];
    const p = parseStatement(rows);
    expect(p.rewards).toEqual({ earned: 82493, expired: 150, balance: 54651 });
    expect(p.lines).toHaveLength(2); // the box isn't read as movements
    expect(parseStatement(rows.filter((r) => !r.includes("GENERADO"))).rewards).toBeNull();

    // No rewards account yet: nothing to suggest until a cashback purchase is found elsewhere.
    expect(matchStatement(db, card, p).rewards).toMatchObject({ earned: 82493, account_id: null, booked: false });
    const wallet = (await call("POST", "/accounts", { name: "Card Cash", kind: "bank" })).body.id;
    const earned = (await call("GET", "/categories")).body.categories.find((c: any) => c.type === "income").id;
    await call("POST", "/transactions", { account_id: wallet, date: "2026-10-07", payee: "HSBC", splits: [{ amount: 289704, category_id: earned }] });
    await call("POST", "/transactions", { account_id: wallet, date: "2026-11-21", payee: "Zarza", splits: [{ amount: -43200 }] });
    expect(matchStatement(db, card, p).rewards).toMatchObject({ account_id: wallet, account_name: "Card Cash", category_id: earned, booked: false });

    // The card's own setting wins, and a booked statement says so.
    const other = (await call("POST", "/accounts", { name: "Points", kind: "asset" })).body.id;
    expect((await call("PATCH", `/accounts/${card}`, { rewards_account_id: other })).body.rewards_account_id).toBe(other);
    const r = matchStatement(db, card, p).rewards!;
    expect(r).toMatchObject({ account_id: other, category_id: null });
    await call("POST", "/transactions", { account_id: other, date: "2026-12-10", client_id: r.client_id, splits: [{ amount: 82493 }] });
    expect(matchStatement(db, card, p).rewards!.booked).toBe(true);
    expect((await call("PATCH", `/accounts/${card}`, { rewards_account_id: card })).status).toBe(400);
    expect((await call("PATCH", `/accounts/${card}`, { rewards_account_id: null })).body.rewards_account_id).toBeNull();
  });

  it("reads a points box (labels are images, only numbers remain) at the bank's own peso value", async () => {
    const box = (moves: string, closing = "7,285 728.50") => [
      "Fecha de corte: 09-Oct-2026",
      "PROGRAMAS DE BENEFICIOS DE LA TARJETA",
      "2,735 273.50",
      "1234 5678 9012 3456", // the card number: four numbers that don't add up
      moves,
      closing,
      "SALDO SOBRE EL QUE SE CALCULARON LOS INTERESES DEL PERIODO",
      "17-Sep-2026 17-Sep-2026 SU ABONO...GRACIAS - $7,347.13",
    ];
    const p = parseStatement(box("4550 0 0 0"));
    expect(p.rewards).toEqual({ earned: 45500, expired: 0, balance: 72850, points: { earned: 4550, expired: 0, balance: 7285 } });
    expect(p.lines).toHaveLength(1);
    // Redeemed and expired points come out of the balance; expired ones are valued too.
    expect(parseStatement(box("600 1,000 50 0", "2,285 228.50")).rewards).toEqual({
      earned: 6000, expired: 500, balance: 22850, points: { earned: 600, expired: 50, balance: 2285 },
    });
    // Numbers that don't add up are not trusted.
    expect(parseStatement(box("4500 0 0 0")).rewards).toBeNull();

    // A deposit of what was earned, entered by hand near the cut-off, is pointed out so it isn't booked twice.
    const premia = (await call("POST", "/accounts", { name: "Points", kind: "bank" })).body.id;
    await call("PATCH", `/accounts/${card}`, { rewards_account_id: premia });
    expect(matchStatement(db, card, p).rewards).toMatchObject({ account_id: premia, booked: false, recorded: null });
    await call("POST", "/transactions", { account_id: premia, date: "2026-12-01", splits: [{ amount: 45500 }] }); // too late
    await call("POST", "/transactions", { account_id: premia, date: "2026-10-07", splits: [{ amount: 45000 }] }); // other amounts
    await call("POST", "/transactions", { account_id: premia, date: "2026-10-08", splits: [{ amount: 46000 }] });
    expect(matchStatement(db, card, p).rewards!.recorded).toBeNull();
    const hand = (await call("POST", "/transactions", { account_id: premia, date: "2026-10-05", splits: [{ amount: 45500 }] })).body.id;
    expect(matchStatement(db, card, p).rewards!.recorded).toEqual({ id: hand, date: "2026-10-05" });
  });

  it("gives an exact-date pair priority over an earlier line that is merely close", async () => {
    const tx = async (date: string) =>
      (await call("POST", "/transactions", { account_id: card, date, payee: "X", splits: [{ amount: -500 }] })).body.id as number;
    const exact = await tx("2026-06-18");
    const other = await tx("2026-06-12");
    const m = matchStatement(db, card, parseStatement([
      "Fecha de corte: 10-Jul-2026",
      "16-Jun-2026 17-Jun-2026 A + $5.00", // 1 day from `exact`, 4 from `other`
      "18-Jun-2026 18-Jun-2026 B + $5.00", // exactly `exact`; `other` is out of its window
    ]));
    expect(m.lines.map((l) => l.match?.id)).toEqual([other, exact]);
  });

  it("rejects a body that isn't a statement PDF", async () => {
    expect((await call("POST", `/accounts/${card}/statement`, Buffer.from("not a pdf"), "application/pdf")).status).toBe(400);
    const blank = makePdf([[30, 700, "Hello"]]);
    expect((await call("POST", `/accounts/${card}/statement`, blank, "application/pdf")).status).toBe(422);
    expect((await call("POST", `/accounts/999/statement`, makePdf([[30, 700, "Fecha de corte: 10-Jul-2026"], ...row(690, "13-Jun-2026", "15-Jun-2026", "A", "+", "$1.00")]), "application/pdf")).status).toBe(400);
  });
});
