import { getLocales } from "expo-localization";

const locale = getLocales()[0]?.languageTag ?? "es-MX";

// Currency is a display setting; the ledger itself is single-currency integer cents.
let currency = "MXN";
export function setCurrency(code: string) {
  currency = code;
  formatter = undefined;
}

let formatter: Intl.NumberFormat | undefined;
function fmt() {
  return (formatter ??= new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "narrowSymbol" }));
}

/** 123456 -> "$1,234.56" */
export function formatCents(cents: number, opts: { sign?: boolean } = {}): string {
  const s = fmt().format(Math.abs(cents) / 100);
  if (cents < 0) return `−${s}`;
  return opts.sign && cents > 0 ? `+${s}` : s;
}

/** Compact form for charts: 1234567 -> "$12.3k" */
export function formatCompact(cents: number): string {
  const v = cents / 100;
  const abs = Math.abs(v);
  const sign = v < 0 ? "−" : "";
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(abs >= 1e7 ? 0 : 1)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(abs >= 1e4 ? 0 : 1)}k`;
  return `${sign}$${abs.toFixed(0)}`;
}

/** Parses what the user typed ("1,234.5", "1234,50", "$ 80") into positive cents, or null. */
export function parseAmount(input: string): number | null {
  let s = input.replace(/[^\d.,]/g, "");
  if (!s) return null;
  const lastSep = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  // A separator followed by 1-2 digits at the end is the decimal point; the rest are grouping.
  if (lastSep > -1 && s.length - lastSep - 1 <= 2) {
    s = s.slice(0, lastSep).replace(/[.,]/g, "") + "." + s.slice(lastSep + 1);
  } else {
    s = s.replace(/[.,]/g, "");
  }
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

let inputFormatter: Intl.NumberFormat | undefined;
/** cents -> editable text with grouping, e.g. -1588032 -> "15,880.32" (parseAmount reads it back). */
export function centsToInput(cents: number): string {
  inputFormatter ??= new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true });
  return inputFormatter.format(Math.abs(cents) / 100);
}

/** Re-formats whatever was typed (on blur); leaves unparseable text alone. */
export function tidyAmountText(text: string): string {
  const c = parseAmount(text);
  return c == null ? text : centsToInput(c);
}
