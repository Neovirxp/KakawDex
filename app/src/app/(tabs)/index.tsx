import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, RefreshControl, SectionList, Text, View } from "react-native";
import { FabButton, PendingBanner } from "../../components/shared";
import { ErrorBox, Loading, Money } from "../../components/ui";
import { useApp, useFetch } from "../../lib/app-context";
import { t } from "../../lib/i18n";
import { GROUPS, useAccountGroups } from "../../lib/account-groups";
import type { Account, Schedule } from "../../lib/types";
import { useTheme } from "../../lib/theme";

export default function Accounts() {
  const theme = useTheme();
  const { invalidate, sync } = useApp();
  const { data, error, loading, reload } = useFetch<{ as_of: string; accounts: Account[] }>("/accounts");
  const [showHidden, setShowHidden] = useState(false);
  const groups = useAccountGroups();
  const schedules = useFetch<{ schedules: Schedule[] }>("/schedules");
  const pending = schedules.data?.schedules.filter((s) => s.status === "overdue" || s.status === "due").length ?? 0;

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
            {pending ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push("/schedules")}
                style={({ pressed }) => ({ marginHorizontal: 12, marginTop: 10, padding: 12, borderRadius: 12, backgroundColor: theme.chip, flexDirection: "row", alignItems: "center", opacity: pressed ? 0.6 : 1 })}
              >
                <Text style={{ color: theme.text, flex: 1 }}>↻ {t.pendingReminders(pending)}</Text>
                <Text style={{ color: theme.brand, fontSize: 18 }}>›</Text>
              </Pressable>
            ) : null}
            <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 }}>
              <Text style={{ color: theme.muted, fontSize: 14 }}>{t.netWorth}</Text>
              <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" }}>
                <Money cents={netWorth} colored={false} style={{ fontSize: 34, fontWeight: "800", color: theme.text }} />
                <Pressable onPress={() => router.push("/manage/accounts")} hitSlop={10} accessibilityRole="button" style={{ paddingBottom: 8 }}>
                  <Text style={{ color: theme.brand, fontSize: 15 }}>{t.arrange}</Text>
                </Pressable>
              </View>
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
            onPress={() => router.push({ pathname: "/account/[id]", params: { id: String(item.id), name: item.name } })}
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
