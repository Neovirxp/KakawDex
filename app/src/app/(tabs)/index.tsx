import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, RefreshControl, SectionList, Text, View } from "react-native";
import { FabButton, PendingBanner } from "../../components/shared";
import { ErrorBox, Loading, Money } from "../../components/ui";
import { useApp, useFetch } from "../../lib/app-context";
import { t } from "../../lib/i18n";
import type { Account, AccountKind } from "../../lib/types";
import { useTheme } from "../../lib/theme";

const GROUPS: { kinds: AccountKind[]; title: string }[] = [
  { kinds: ["bank"], title: t.kind_bank },
  { kinds: ["cash"], title: t.kind_cash },
  { kinds: ["credit"], title: t.kind_credit },
  { kinds: ["investment"], title: t.kind_investment },
  { kinds: ["asset"], title: t.kind_asset },
  { kinds: ["liability"], title: t.kind_liability },
];

export default function Accounts() {
  const theme = useTheme();
  const { invalidate, sync } = useApp();
  const { data, error, loading, reload } = useFetch<{ as_of: string; accounts: Account[] }>("/accounts");
  const [showHidden, setShowHidden] = useState(false);

  const { sections, netWorth, hiddenCount } = useMemo(() => {
    const accounts = data?.accounts ?? [];
    const visible = accounts.filter((a) => a.active || showHidden);
    const sections = GROUPS.map((g) => {
      const items = visible.filter((a) => g.kinds.includes(a.kind));
      return { title: g.title, total: items.filter((a) => a.active).reduce((s, a) => s + a.balance, 0), data: items };
    }).filter((s) => s.data.length);
    return {
      sections,
      netWorth: accounts.filter((a) => a.active).reduce((s, a) => s + a.balance, 0),
      hiddenCount: accounts.filter((a) => !a.active).length,
    };
  }, [data, showHidden]);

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
            <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 }}>
              <Text style={{ color: theme.muted, fontSize: 14 }}>{t.netWorth}</Text>
              <Money cents={netWorth} colored={false} style={{ fontSize: 34, fontWeight: "800", color: theme.text }} />
            </View>
          </View>
        }
        renderSectionHeader={({ section }) => (
          <View style={{ flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 16, paddingTop: 22, paddingBottom: 6 }}>
            <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5 }}>{section.title}</Text>
            <Money cents={section.total} colored={false} style={{ color: theme.muted, fontSize: 13, fontWeight: "700" }} />
          </View>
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
