import { t } from "./i18n";
import type { Frequency } from "./types";

export const FREQUENCIES: { value: Frequency; label: string }[] = [
  { value: "weekly", label: t.freq_weekly },
  { value: "biweekly", label: t.freq_biweekly },
  { value: "semimonthly", label: t.freq_semimonthly },
  { value: "monthly", label: t.freq_monthly },
  { value: "quarterly", label: t.freq_quarterly },
  { value: "yearly", label: t.freq_yearly },
];

export const frequencyLabel = (f: Frequency) => FREQUENCIES.find((x) => x.value === f)?.label ?? f;

export function whenLabel(daysUntil: number) {
  if (daysUntil === 0) return t.dueToday;
  return daysUntil > 0 ? t.dueIn(daysUntil) : t.overdueBy(-daysUntil);
}
