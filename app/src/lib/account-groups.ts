import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";
import { t } from "./i18n";
import type { AccountKind } from "./types";

export type GroupKey = AccountKind;

export const GROUPS: { key: GroupKey; title: string }[] = [
  { key: "bank", title: t.kind_bank },
  { key: "cash", title: t.kind_cash },
  { key: "credit", title: t.kind_credit },
  { key: "investment", title: t.kind_investment },
  { key: "asset", title: t.kind_asset },
  { key: "liability", title: t.kind_liability },
];

interface Prefs {
  order: GroupKey[];
  collapsed: GroupKey[];
}

const KEY = "kakawdex.accountGroups";
const DEFAULT: Prefs = { order: GROUPS.map((g) => g.key), collapsed: [] };
let prefs: Prefs = DEFAULT;
const listeners = new Set<() => void>();

/** Keeps only known groups and appends any missing ones, so a stored order survives new group types. */
function normalize(p: Partial<Prefs>): Prefs {
  const known = new Set(GROUPS.map((g) => g.key));
  const order = (p.order ?? []).filter((k) => known.has(k));
  for (const g of GROUPS) if (!order.includes(g.key)) order.push(g.key);
  return { order, collapsed: (p.collapsed ?? []).filter((k) => known.has(k)) };
}

function set(next: Prefs) {
  prefs = next;
  listeners.forEach((l) => l());
  AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
}

AsyncStorage.getItem(KEY)
  .then((raw) => {
    if (raw) {
      prefs = normalize(JSON.parse(raw));
      listeners.forEach((l) => l());
    }
  })
  .catch(() => {});

/** Group order and collapsed state for the accounts screen, stored on this device. */
export function useAccountGroups() {
  const p = useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => prefs,
  );
  return {
    order: p.order,
    isCollapsed: (k: GroupKey) => p.collapsed.includes(k),
    toggle: (k: GroupKey) => set({ ...prefs, collapsed: prefs.collapsed.includes(k) ? prefs.collapsed.filter((x) => x !== k) : [...prefs.collapsed, k] }),
    /** moves among the groups the user actually has, skipping empty ones */
    move: (k: GroupKey, delta: -1 | 1, present: GroupKey[]) => {
      const visible = prefs.order.filter((x) => present.includes(x));
      const target = visible[visible.indexOf(k) + delta];
      if (!target) return;
      const order = [...prefs.order];
      const a = order.indexOf(k);
      const b = order.indexOf(target);
      [order[a], order[b]] = [order[b], order[a]];
      set({ ...prefs, order });
    },
  };
}
