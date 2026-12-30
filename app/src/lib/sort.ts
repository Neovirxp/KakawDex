export type TransactionSort = "date_desc" | "date_asc" | "amount_desc" | "amount_asc" | "payee_asc";

/** Same order the server applies, for lists that are already fully loaded. */
export function sortRows<T extends { date: string; id: number; payee?: string | null }>(rows: T[], sort: TransactionSort, amount: (r: T) => number): T[] {
  const byDateDesc = (a: T, b: T) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1);
  const cmp: Record<TransactionSort, (a: T, b: T) => number> = {
    date_desc: byDateDesc,
    date_asc: (a, b) => -byDateDesc(a, b),
    amount_desc: (a, b) => amount(b) - amount(a) || byDateDesc(a, b),
    amount_asc: (a, b) => amount(a) - amount(b) || byDateDesc(a, b),
    payee_asc: (a, b) => {
      const pa = a.payee ?? "";
      const pb = b.payee ?? "";
      if (!pa !== !pb) return pa ? -1 : 1; // no payee last
      return pa.localeCompare(pb, undefined, { sensitivity: "base" }) || byDateDesc(a, b);
    },
  };
  return [...rows].sort(cmp[sort]);
}
