import { t } from "./i18n";

export type Period = "month" | "lastMonth" | "3m" | "12m" | "ytd" | "lastYear";

export const PERIODS: { value: Period; label: string }[] = [
  { value: "month", label: t.thisMonth },
  { value: "lastMonth", label: t.lastMonth },
  { value: "3m", label: t.last3 },
  { value: "12m", label: t.last12 },
  { value: "ytd", label: t.thisYear },
  { value: "lastYear", label: t.lastYear },
];

export const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function rangeFor(p: Period, now = new Date()): { from: string; to: string } {
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (p) {
    case "month":
      return { from: iso(new Date(y, m, 1)), to: iso(now) };
    case "lastMonth":
      return { from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) };
    case "3m":
      return { from: iso(new Date(y, m - 2, 1)), to: iso(now) };
    case "12m":
      return { from: iso(new Date(y, m - 11, 1)), to: iso(now) };
    case "ytd":
      return { from: iso(new Date(y, 0, 1)), to: iso(now) };
    case "lastYear":
      return { from: iso(new Date(y - 1, 0, 1)), to: iso(new Date(y - 1, 11, 31)) };
  }
}

const daysIn = (y: number, m0: number) => new Date(y, m0 + 1, 0).getDate();

/**
 * The same-length window right before `range`, shifted by whole months:
 * Nov 1–30 -> Oct 1–31; Dec 1–15 -> Nov 1–15; Jan–Dec -> the previous Jan–Dec.
 */
export function previousRange(r: { from: string; to: string }): { from: string; to: string } {
  const [fy, fm, fd] = r.from.split("-").map(Number);
  const [ty, tm, td] = r.to.split("-").map(Number);
  const months = (ty - fy) * 12 + (tm - fm) + 1;
  const from = new Date(fy, fm - 1 - months, fd);
  const toMonth = new Date(ty, tm - 1 - months, 1);
  const last = daysIn(toMonth.getFullYear(), toMonth.getMonth());
  // A range that ends on a month's last day compares with the whole previous month.
  const day = td === daysIn(ty, tm - 1) ? last : Math.min(td, last);
  return { from: iso(from), to: iso(new Date(toMonth.getFullYear(), toMonth.getMonth(), day)) };
}

export const monthAxis = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "short" }).replace(".", "");
};

export const monthLabel = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "short", year: "2-digit" });
};
