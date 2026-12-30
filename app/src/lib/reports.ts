import { t } from "./i18n";

export type ReportKind = "spending" | "income" | "payees" | "cashflow" | "networth" | "compare";

export const REPORTS: { kind: ReportKind; title: string; desc: string; glyph: string }[] = [
  { kind: "spending", title: t.rep_spendingCat, desc: t.rep_spendingCatDesc, glyph: "◔" },
  { kind: "income", title: t.rep_incomeCat, desc: t.rep_incomeCatDesc, glyph: "◕" },
  { kind: "payees", title: t.rep_payees, desc: t.rep_payeesDesc, glyph: "☰" },
  { kind: "cashflow", title: t.rep_cashflow, desc: t.rep_cashflowDesc, glyph: "⇅" },
  { kind: "compare", title: t.rep_compare, desc: t.rep_compareDesc, glyph: "⇆" },
  { kind: "networth", title: t.rep_networth, desc: t.rep_networthDesc, glyph: "↗" },
];
