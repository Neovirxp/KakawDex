import { expect, it } from "vitest";
import { sortRows } from "../src/lib/sort";

const rows = [
  { id: 1, date: "2026-03-01", amount: -500, payee: "Bravo" },
  { id: 2, date: "2026-03-01", amount: 900, payee: "alpha" },
  { id: 3, date: "2026-03-02", amount: -50, payee: null },
  { id: 4, date: "2026-02-15", amount: -500, payee: "Charlie" },
  { id: 5, date: "2026-03-05", amount: 100, payee: "Alpha" },
  { id: 6, date: "2026-01-20", amount: -7000, payee: "bravo" },
];
const ids = (s: Parameters<typeof sortRows>[1]) => sortRows(rows, s, (r) => r.amount).map((r) => r.id);

it("matches the server's orders", () => {
  expect(ids("date_desc")).toEqual([5, 3, 2, 1, 4, 6]);
  expect(ids("date_asc")).toEqual([6, 4, 1, 2, 3, 5]);
  expect(ids("amount_asc")).toEqual([6, 1, 4, 3, 5, 2]); // ties: newest first
  expect(ids("amount_desc")).toEqual([2, 5, 3, 1, 4, 6]);
  expect(ids("payee_asc")).toEqual([5, 2, 1, 6, 4, 3]); // case-insensitive, no payee last
});

it("sorts by the amount it is given (the category share)", () => {
  const share: Record<number, number> = { 1: -10, 6: -5 };
  expect(sortRows(rows, "amount_asc", (r) => share[r.id] ?? 0).slice(0, 2).map((r) => r.id)).toEqual([1, 6]);
});
