import { previousRange } from "../src/lib/periods";
import { describe, expect, it, vi } from "vitest";
vi.mock("expo-localization", () => ({ getLocales: () => [{ languageTag: "es-MX", languageCode: "es" }] }));
const { parseAmount, centsToInput, formatCents } = await import("../src/lib/money");

describe("parseAmount", () => {
  it.each([
    ["1,234.50", 123450], ["1234,50", 123450], ["1.234,5", 123450], ["$ 80", 8000], ["80", 8000],
    ["0.99", 99], ["12,345", 1234500], ["1,234,567", 123456700], ["", null], ["abc", null], ["7.", 700],
  ])("%s -> %s", (input, cents) => expect(parseAmount(input)).toBe(cents));
});

describe("round trip", () => {
  it.each([-12345, 8000, 99, 100000])("%s", (c) => expect(parseAmount(centsToInput(c))).toBe(Math.abs(c)));
});

it("shows editable amounts with grouping and two decimals", () => {
  expect(centsToInput(-1588032)).toBe("15,880.32");
  expect(centsToInput(761600)).toBe("7,616.00");
  expect(centsToInput(99)).toBe("0.99");
});

it("formats negatives with a minus sign", () => {
  expect(formatCents(-123456)).toMatch(/^−\$1,234\.56$/);
  expect(formatCents(500, { sign: true })).toMatch(/^\+\$5\.00$/);
});

it("compares with the matching previous window", () => {
  expect(previousRange({ from: "2026-11-01", to: "2026-11-30" })).toEqual({ from: "2026-10-01", to: "2026-10-31" });
  expect(previousRange({ from: "2026-03-01", to: "2026-03-31" })).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  expect(previousRange({ from: "2026-12-01", to: "2026-12-15" })).toEqual({ from: "2026-11-01", to: "2026-11-15" });
  expect(previousRange({ from: "2026-01-01", to: "2026-12-30" })).toEqual({ from: "2025-01-01", to: "2025-12-30" });
  expect(previousRange({ from: "2026-10-01", to: "2026-12-30" })).toEqual({ from: "2026-07-01", to: "2026-09-30" });
});
