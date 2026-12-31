import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, SectionList, Text, View } from "react-native";
import { BalanceChart, Sparkline, useBalances, useSeries } from "../../components/charts";
import { FabButton, PendingBanner } from "../../components/shared";
import { ErrorBox, Loading, Money } from "../../components/ui";
import { useApp, useFetch } from "../../lib/app-context";
import { useDesktop } from "../../lib/desktop";
import { t } from "../../lib/i18n";
import { GROUPS, useAccountGroups } from "../../lib/account-groups";
import type { Account } from "../../lib/types";
import { useTheme } from "../../lib/theme";

export default function Accounts() {
  const theme = useTheme();
  const series = useSeries();
  const { invalidate, sync } = useApp();
  const { data, error, loading, reload } = useFetch<{ as_of: string; accounts: Account[] }>("/accounts");
  const [showHidden, setShowHidden] = useState(false);
  const groups = useAccountGroups();
  const desktop = useDesktop();
  const history = useBalances();
  const trend = useMemo(() => new Map((history.data?.accounts ?? []).map((a) => [a.id, a.balances])), [history.data]);
  const groupTrend = (ids: number[]) => (history.data ? history.data.months.map((_, i) => ids.reduce((s, id) => s + (trend.get(id)?.[i] ?? 0), 0)) : []);

  const { sections, netWorth, hiddenCount } = useMemo(() => {
    const accounts = data?.accounts ?? [];
    const visible = accounts.filter((a) => a.active || showHidden);
    const sections = groups.order
      .map((key) => {
        const items = visible.filter((a) => a.kind === key);
        const collapsed = groups.isCollapsed(key);
        return {
          key,
          title: GROUPS.find((g) => g.key === key)!.title,
          total: items.filter((a) => a.active).reduce((s, a) => s + a.balance, 0),
          count: items.length,
          ids: items.filter((a) => a.active).map((a) => a.id),
          collapsed,
          // A collapsed group keeps its header and total but renders no rows.
          data: collapsed ? [] : items,
        };
      })
      .filter((s) => s.count);
    return {
      sections,
      netWorth: accounts.filter((a) => a.active).reduce((s, a) => s + a.balance, 0),
      hiddenCount: accounts.filter((a) => !a.active).length,
    };
  }, [data, showHidden, groups]);

  if (error && !data) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Loading />;

  const open = (a: Account) => router.push({ pathname: "/account/[id]", params: { id: String(a.id), name: a.name } });

  if (desktop) {
    const num = { fontSize: 13, fontVariant: ["tabular-nums" as const], textAlign: "right" as const };
    const hcell = { color: theme.muted, fontSize: 12, fontWeight: "700" as const, textAlign: "right" as const };
    return (
      <View style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60, width: "100%", maxWidth: 1280, alignSelf: "center", gap: 16 }}>
          <PendingBanner />
          <View style={{ flexDirection: "row", alignItems: "flex-end" }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: theme.muted, fontSize: 14 }}>{t.netWorth}</Text>
              <Money cents={netWorth} colored={false} style={{ fontSize: 34, fontWeight: "800", color: theme.text }} />
            </View>
            <Pressable onPress={() => router.push("/manage/accounts")} hitSlop={10} accessibilityRole="button" style={{ paddingBottom: 8 }}>
              <Text style={{ color: theme.brand, fontSize: 15 }}>{t.arrange}</Text>
            </Pressable>
          </View>
          <View style={{ flexDirection: "row", gap: 16, alignItems: "stretch" }}>
            <View style={{ flex: 2, padding: 16, borderRadius: 14, backgroundColor: theme.card, borderWidth: 0.5, borderColor: theme.border }}>
              <Text style={{ color: theme.muted, fontSize: 13 }}>{t.netWorthTrend}</Text>
              <BalanceChart data={history.data} />
            </View>
            <View style={{ flex: 1, padding: 16, borderRadius: 14, backgroundColor: theme.card, borderWidth: 0.5, borderColor: theme.border }}>
              <Text style={{ color: theme.muted, fontSize: 13, marginBottom: 6 }}>{t.byGroup}</Text>
              {/* Debts are drawn by size; their amounts keep the sign. */}
              {sections.map((sec) => (
                <View key={sec.key} style={{ paddingVertical: 6 }}>
                  <View style={{ flexDirection: "row", marginBottom: 4 }}>
                    <Text style={{ color: theme.text, fontSize: 13, flex: 1 }}>{sec.title}</Text>
                    <Money cents={sec.total} style={{ fontSize: 13, fontVariant: ["tabular-nums"] }} />
                  </View>
                  <View style={{ height: 8, borderRadius: 4, backgroundColor: theme.chip }}>
                    <View
                      style={{
                        width: `${Math.max(1, (Math.abs(sec.total) / Math.max(1, ...sections.map((x) => Math.abs(x.total)))) * 100)}%`,
                        height: 8,
                        borderRadius: 4,
                        backgroundColor: sec.total < 0 ? theme.negative : series.s1,
                      }}
                    />
                  </View>
                </View>
              ))}
            </View>
          </View>
          <View style={{ borderRadius: 14, backgroundColor: theme.card, borderWidth: 0.5, borderColor: theme.border, overflow: "hidden" }}>
            <View style={{ flexDirection: "row", gap: 16, paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 0.5, borderBottomColor: theme.border }}>
              <Text style={[hcell, { flex: 1, textAlign: "left" }]}>{t.tableAccount}</Text>
              <Text style={[hcell, { width: 130, textAlign: "center" }]}>{t.last12Short}</Text>
              <Text style={[hcell, { width: 110 }]}>{t.tableTransactions}</Text>
              <Text style={[hcell, { width: 150 }]}>{t.tableScheduled}</Text>
              <Text style={[hcell, { width: 160 }]}>{t.tableBalance}</Text>
            </View>
            {sections.map((sec) => (
              <View key={sec.key}>
                <Pressable
                  onPress={() => groups.toggle(sec.key)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: !sec.collapsed }}
                  style={{ flexDirection: "row", alignItems: "center", gap: 16, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: theme.chip }}
                >
                  <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "700", letterSpacing: 0.5, flex: 1 }}>
                    {sec.collapsed ? "▶" : "▼"} {sec.title.toUpperCase()}
                    {sec.collapsed ? ` · ${sec.count}` : ""}
                  </Text>
                  <View style={{ width: 130, alignItems: "center" }}>
                    <Sparkline values={groupTrend(sec.ids)} />
                  </View>
                  <View style={{ width: 110 + 150 + 16 }} />
                  <Money cents={sec.total} colored={false} style={{ ...num, width: 160, color: theme.text, fontWeight: "700" }} />
                </Pressable>
                {sec.data.map((a) => (
                  <Pressable
                    key={a.id}
                    accessibilityRole="link"
                    onPress={() => open(a)}
                    style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => ({
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 16,
                      paddingHorizontal: 16,
                      paddingLeft: 34,
                      paddingVertical: 9,
                      borderTopWidth: 0.5,
                      borderTopColor: theme.border,
                      backgroundColor: hovered ? theme.bg : "transparent",
                      opacity: pressed ? 0.7 : a.active ? 1 : 0.55,
                    })}
                  >
                    <Text style={{ color: theme.text, fontSize: 14, flex: 1 }} numberOfLines={1}>
                      {a.name}
                      {a.active ? "" : ` · ${t.tableHiddenOne}`}
                    </Text>
                    <View style={{ width: 130, alignItems: "center" }}>
                      <Sparkline values={trend.get(a.id) ?? []} />
                    </View>
                    <Text style={[num, { width: 110, color: theme.muted }]}>{a.transaction_count.toLocaleString()}</Text>
                    <View style={{ width: 150, alignItems: "flex-end" }}>
                      {a.future_amount ? <Money cents={a.future_amount} sign style={num} /> : <Text style={[num, { color: theme.muted }]}>—</Text>}
                    </View>
                    <Money cents={a.balance} style={{ ...num, width: 160, fontWeight: "600", fontSize: 14 }} />
                  </Pressable>
                ))}
              </View>
            ))}
            <View style={{ flexDirection: "row", gap: 16, paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: 1, borderTopColor: theme.border }}>
              <Text style={{ color: theme.text, fontWeight: "700", flex: 1 }}>{t.netWorth}</Text>
              <Money cents={netWorth} colored={false} style={{ ...num, width: 160, color: theme.text, fontWeight: "800", fontSize: 14 }} />
            </View>
          </View>
          {hiddenCount ? (
            <Pressable onPress={() => setShowHidden((v) => !v)} style={{ alignItems: "center" }}>
              <Text style={{ color: theme.brand }}>
                {showHidden ? t.hideHidden : t.showHidden} ({hiddenCount})
              </Text>
            </Pressable>
          ) : null}
        </ScrollView>
        <FabButton onPress={() => router.push("/transaction/edit")} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <SectionList
        sections={sections}
        keyExtractor={(a) => String(a.id)}
        stickySectionHeadersEnabled={false}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => (sync(), invalidate())} tintColor={theme.brand} />}
        ListHeaderComponent={
          <View>
            <PendingBanner />
            <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 }}>
              <Text style={{ color: theme.muted, fontSize: 14 }}>{t.netWorth}</Text>
              <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" }}>
                <Money cents={netWorth} colored={false} style={{ fontSize: 34, fontWeight: "800", color: theme.text }} />
                <Pressable onPress={() => router.push("/manage/accounts")} hitSlop={10} accessibilityRole="button" style={{ paddingBottom: 8 }}>
                  <Text style={{ color: theme.brand, fontSize: 15 }}>{t.arrange}</Text>
                </Pressable>
              </View>
            </View>
            <View style={{ marginHorizontal: 12, marginTop: 8, padding: 12, borderRadius: 14, backgroundColor: theme.card }}>
              <Text style={{ color: theme.muted, fontSize: 13 }}>{t.netWorthTrend}</Text>
              <BalanceChart data={history.data} />
            </View>
          </View>
        }
        renderSectionHeader={({ section }) => (
          <Pressable
            onPress={() => groups.toggle(section.key)}
            accessibilityRole="button"
            accessibilityState={{ expanded: !section.collapsed }}
            style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingTop: 22, paddingBottom: 6 }}
          >
            <Text style={{ color: theme.muted, fontSize: 12, width: 16 }}>{section.collapsed ? "▶" : "▼"}</Text>
            <Text style={{ flex: 1, color: theme.muted, fontSize: 13, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5 }}>
              {section.title}
              {section.collapsed ? ` · ${section.count}` : ""}
            </Text>
            <Money cents={section.total} colored={false} style={{ color: theme.muted, fontSize: 13, fontWeight: "700" }} />
          </Pressable>
        )}
        renderItem={({ item, index, section }) => (
          <Pressable
            onPress={() => open(item)}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: 16,
              paddingVertical: 13,
              backgroundColor: pressed ? theme.chip : theme.card,
              borderTopLeftRadius: index === 0 ? 14 : 0,
              borderTopRightRadius: index === 0 ? 14 : 0,
              borderBottomLeftRadius: index === section.data.length - 1 ? 14 : 0,
              borderBottomRightRadius: index === section.data.length - 1 ? 14 : 0,
              marginHorizontal: 12,
              borderBottomWidth: index === section.data.length - 1 ? 0 : 0.5,
              borderBottomColor: theme.border,
              opacity: item.active ? 1 : 0.55,
            })}
          >
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={{ color: theme.text, fontSize: 16 }} numberOfLines={1}>
                {item.name}
              </Text>
              {item.future_amount ? (
                <Text style={{ color: theme.muted, fontSize: 12, marginTop: 2 }}>
                  <Money cents={item.future_amount} sign style={{ fontSize: 12 }} /> {t.scheduled}
                </Text>
              ) : null}
            </View>
            <Money cents={item.balance} style={{ fontSize: 16, fontWeight: "600" }} />
          </Pressable>
        )}
        ListFooterComponent={
          hiddenCount ? (
            <Pressable onPress={() => setShowHidden((v) => !v)} style={{ padding: 20, alignItems: "center" }}>
              <Text style={{ color: theme.brand }}>
                {showHidden ? t.hideHidden : t.showHidden} ({hiddenCount})
              </Text>
            </Pressable>
          ) : (
            <View style={{ height: 100 }} />
          )
        }
        contentContainerStyle={{ paddingBottom: 100 }}
      />
      <FabButton onPress={() => router.push("/transaction/edit")} />
    </View>
  );
}
