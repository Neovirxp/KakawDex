import { router, usePathname, useGlobalSearchParams } from "expo-router";
import { useMemo } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { GROUPS, useAccountGroups } from "../lib/account-groups";
import { useFetch } from "../lib/app-context";
import { t } from "../lib/i18n";
import { formatCents } from "../lib/money";
import { useTheme } from "../lib/theme";
import type { Account, Schedule } from "../lib/types";

const NAV = [
  { path: "/", label: () => t.budget, glyph: "◔" },
  { path: "/accounts", label: () => t.accounts, glyph: "$" },
  { path: "/schedules", label: () => t.schedules, glyph: "↻" },
  { path: "/reports", label: () => t.reports, glyph: "▤" },
  { path: "/uncategorized", label: () => t.uncatTitle, glyph: "?" },
  { path: "/settings", label: () => t.settings, glyph: "⚙" },
] as const;

/** Desktop sidebar, after Quicken's: sections, then accounts by group with balances and net worth. */
export function Sidebar() {
  const theme = useTheme();
  const pathname = usePathname();
  const params = useGlobalSearchParams<{ id?: string }>();
  const groups = useAccountGroups();
  const accounts = useFetch<{ accounts: Account[] }>("/accounts");
  const schedules = useFetch<{ schedules: Schedule[] }>("/schedules");
  const due = schedules.data?.schedules.filter((s) => s.status === "overdue" || s.status === "due").length ?? 0;
  const uncategorized = useFetch<{ count: number }>("/transactions/uncategorized/count").data?.count ?? 0;
  const badges: Record<string, number> = { "/schedules": due, "/uncategorized": uncategorized };

  const { sections, netWorth } = useMemo(() => {
    const active = (accounts.data?.accounts ?? []).filter((a) => a.active);
    return {
      sections: groups.order
        .map((key) => {
          const items = active.filter((a) => a.kind === key);
          return { key, title: GROUPS.find((g) => g.key === key)!.title, items, total: items.reduce((s, a) => s + a.balance, 0) };
        })
        .filter((s) => s.items.length),
      netWorth: active.reduce((s, a) => s + a.balance, 0),
    };
  }, [accounts.data, groups.order]);

  const openAccount = (a: Account) => {
    const params = { id: String(a.id), name: a.name };
    // Switching between accounts replaces the register instead of stacking one per click.
    if (pathname.startsWith("/account/")) router.replace({ pathname: "/account/[id]", params });
    else router.push({ pathname: "/account/[id]", params });
  };
  const selectedAccount = pathname.startsWith("/account/") ? Number(params.id) : null;

  return (
    <View style={{ width: 270, backgroundColor: theme.card, borderRightWidth: 1, borderRightColor: theme.border }}>
      <ScrollView contentContainerStyle={{ paddingVertical: 14 }}>
        <Text style={{ color: theme.brand, fontSize: 22, fontWeight: "800", paddingHorizontal: 18, marginBottom: 12 }}>KakawDex</Text>
        {NAV.map((n) => {
          const active = n.path === "/" ? pathname === "/" : pathname.startsWith(n.path);
          return (
            <Pressable
              key={n.path}
              accessibilityRole="link"
              onPress={() => router.navigate(n.path)}
              style={({ hovered }: { hovered?: boolean }) => ({
                flexDirection: "row",
                alignItems: "center",
                paddingHorizontal: 18,
                paddingVertical: 8,
                backgroundColor: active ? theme.chip : hovered ? theme.bg : "transparent",
              })}
            >
              <Text style={{ color: active ? theme.brand : theme.muted, width: 24, fontWeight: "700" }}>{n.glyph}</Text>
              <Text style={{ color: theme.text, fontWeight: active ? "700" : "400", flex: 1 }}>{n.label()}</Text>
              {badges[n.path] ? (
                <Text
                  style={{
                    color: n.path === "/schedules" ? "#fff" : theme.text,
                    backgroundColor: n.path === "/schedules" ? theme.negative : theme.chip,
                    borderRadius: 9, minWidth: 18, textAlign: "center", fontSize: 11, fontWeight: "700", paddingHorizontal: 5, overflow: "hidden",
                  }}
                >
                  {badges[n.path]}
                </Text>
              ) : null}
            </Pressable>
          );
        })}

        <View style={{ height: 1, backgroundColor: theme.border, marginVertical: 12, marginHorizontal: 18 }} />

        {sections.map((s) => (
          <View key={s.key} style={{ marginBottom: 10 }}>
            <Pressable
              onPress={() => groups.toggle(s.key)}
              style={{ flexDirection: "row", paddingHorizontal: 18, paddingVertical: 4 }}
            >
              <Text style={{ color: theme.muted, fontSize: 11, fontWeight: "700", letterSpacing: 0.6, flex: 1 }}>
                {groups.isCollapsed(s.key) ? "▶" : "▼"} {s.title.toUpperCase()}
              </Text>
              <Text style={{ color: theme.muted, fontSize: 11, fontWeight: "700" }}>{formatCents(s.total)}</Text>
            </Pressable>
            {groups.isCollapsed(s.key)
              ? null
              : s.items.map((a) => {
                  const selected = selectedAccount === a.id;
                  return (
                    <Pressable
                      key={a.id}
                      accessibilityRole="link"
                      onPress={() => openAccount(a)}
                      style={({ hovered }: { hovered?: boolean }) => ({
                        flexDirection: "row",
                        paddingLeft: 30,
                        paddingRight: 18,
                        paddingVertical: 5,
                        backgroundColor: selected ? theme.brand : hovered ? theme.bg : "transparent",
                      })}
                    >
                      <Text style={{ color: selected ? theme.brandText : theme.text, fontSize: 13, flex: 1 }} numberOfLines={1}>
                        {a.name}
                      </Text>
                      <Text style={{ color: selected ? theme.brandText : a.balance < 0 ? theme.negative : theme.text, fontSize: 13, fontVariant: ["tabular-nums"] }}>
                        {formatCents(a.balance)}
                      </Text>
                    </Pressable>
                  );
                })}
          </View>
        ))}

        <View style={{ flexDirection: "row", paddingHorizontal: 18, paddingTop: 10, borderTopWidth: 1, borderTopColor: theme.border, marginTop: 4 }}>
          <Text style={{ color: theme.text, fontWeight: "700", flex: 1 }}>{t.netWorth}</Text>
          <Text style={{ color: theme.text, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{formatCents(netWorth)}</Text>
        </View>
      </ScrollView>
    </View>
  );
}
