import { router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import {
  SortBar,
  sortRows,
  type TransactionSort,
} from "../../components/SortBar";
import { ErrorBox, Loading, Money } from "../../components/ui";
import { useFetch } from "../../lib/app-context";
import { qs } from "../../lib/api";
import { t } from "../../lib/i18n";
import type { RegisterRow } from "../../lib/types";
import { useTheme } from "../../lib/theme";

/** The transactions behind a report row (a category or payee over a date range). */
export default function ReportTransactions() {
  const p = useLocalSearchParams<{
    title?: string;
    category_id?: string;
    payee_id?: string;
    from?: string;
    to?: string;
  }>();
  const theme = useTheme();
  const r = useFetch<{ items: RegisterRow[] }>(
    `/transactions${qs({ category_id: p.category_id, payee_id: p.payee_id, from: p.from, to: p.to, limit: 500 })}`,
  );
  const shown = (x: RegisterRow) => x.category_amount ?? x.amount;
  const total = r.data?.items.reduce((s, x) => s + shown(x), 0) ?? 0;
  const [sort, setSort] = useState<TransactionSort>("date_desc");
  // Everything for the report row is already loaded, so sort here (by the amount shown, i.e. the category share).
  const items = useMemo(
    () =>
      r.data
        ? sortRows(r.data.items, sort, (x) => x.category_amount ?? x.amount)
        : [],
    [r.data, sort],
  );
  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: p.title ?? t.transactions }} />
      {r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : null}
      {!r.data ? (
        <Loading />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(x) => String(x.id)}
          ListHeaderComponent={
            <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
              <SortBar value={sort} onChange={setSort} />
              <View
                style={{
                  paddingVertical: 8,
                  flexDirection: "row",
                  justifyContent: "space-between",
                }}
              >
                <Text style={{ color: theme.muted }}>
                  {p.from} → {p.to} · {r.data.items.length}
                </Text>
                <Money cents={total} style={{ fontWeight: "700" }} />
              </View>
            </View>
          }
          ListEmptyComponent={
            <Text
              style={{ color: theme.muted, textAlign: "center", margin: 32 }}
            >
              {t.noTransactions}
            </Text>
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() =>
                router.push({
                  pathname: "/transaction/edit",
                  params: { id: String(item.id) },
                })
              }
              style={({ pressed }) => ({
                flexDirection: "row",
                paddingHorizontal: 16,
                paddingVertical: 11,
                backgroundColor: pressed ? theme.chip : theme.card,
                borderBottomWidth: 0.5,
                borderBottomColor: theme.border,
              })}
            >
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text
                  style={{ color: theme.text, fontSize: 16 }}
                  numberOfLines={1}
                >
                  {item.payee || item.memo || "—"}
                </Text>
                <Text
                  style={{ color: theme.muted, fontSize: 12, marginTop: 2 }}
                  numberOfLines={1}
                >
                  {item.date} · {item.account_name} ·{" "}
                  {item.category_label ?? t.uncategorized}
                </Text>
              </View>
              <View style={{ alignItems: "flex-end" }}>
                <Money
                  cents={shown(item)}
                  style={{ fontSize: 16, fontWeight: "600" }}
                />
                {shown(item) !== item.amount ? (
                  <Money
                    cents={item.amount}
                    colored={false}
                    style={{ fontSize: 12, color: theme.muted }}
                  />
                ) : null}
              </View>
            </Pressable>
          )}
        />
      )}
    </View>
  );
}
