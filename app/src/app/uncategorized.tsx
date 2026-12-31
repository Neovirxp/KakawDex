import { router, Stack } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { CategoryPicker, type CategoryChoice } from "../components/pickers";
import { Button, ErrorBox, Loading, Money } from "../components/ui";
import { useApp, useFetch } from "../lib/app-context";
import { notify } from "../lib/confirm";
import { useDesktop } from "../lib/desktop";
import { t } from "../lib/i18n";
import { useTheme } from "../lib/theme";
import type { Account, Category, UncategorizedItem } from "../lib/types";

type Choice = Exclude<CategoryChoice, { type: "none" }>;

const fromSuggestion = (i: UncategorizedItem): Choice | null =>
  !i.suggestion
    ? null
    : i.suggestion.transfer_account_id
      ? { type: "transfer", accountId: i.suggestion.transfer_account_id, label: i.suggestion.label.replace(/^\[|\]$/g, "") }
      : { type: "category", id: i.suggestion.category_id!, label: i.suggestion.label };

/** Lines that say the same thing get the same category when one of them is picked. */
const sameText = (i: UncategorizedItem) => (i.memo ?? i.payee ?? "").trim().toLowerCase();

/** Every transaction without a category, with the category similar ones had; check and apply in one go. */
export default function Uncategorized() {
  const theme = useTheme();
  const desktop = useDesktop();
  const { api, invalidate } = useApp();
  const list = useFetch<{ items: UncategorizedItem[] }>("/transactions/uncategorized");
  const cats = useFetch<{ categories: Category[] }>("/categories");
  const accts = useFetch<{ accounts: Account[] }>("/accounts");
  const [choices, setChoices] = useState<Record<number, Choice | null>>({});
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [picking, setPicking] = useState<UncategorizedItem | null>(null);
  const [saving, setSaving] = useState(false);

  // Start from the suggestions, checked; keep what the user changed when the list reloads.
  const seen = useRef(new Set<number>());
  useEffect(() => {
    if (!list.data) return;
    const fresh = list.data.items.filter((i) => !seen.current.has(i.id));
    fresh.forEach((i) => seen.current.add(i.id));
    setChoices((prev) => ({ ...prev, ...Object.fromEntries(fresh.map((i) => [i.id, fromSuggestion(i)])) }));
    setChecked((prev) => {
      const ids = new Set(list.data!.items.map((i) => i.id));
      return new Set([...[...prev].filter((id) => ids.has(id)), ...fresh.filter((i) => i.suggestion?.confidence === "high" && i.split_count === 1).map((i) => i.id)]);
    });
  }, [list.data]);

  const items = useMemo(() => list.data?.items ?? [], [list.data]);
  const ready = useMemo(() => items.filter((i) => checked.has(i.id) && choices[i.id] && i.split_count === 1), [items, checked, choices]);

  const pick = (row: UncategorizedItem, c: CategoryChoice) => {
    const choice = c.type === "none" ? null : c;
    const text = sameText(row);
    const prevLabel = choices[row.id]?.label ?? null;
    const nextChoices = { ...choices };
    const nextChecked = new Set(checked);
    for (const i of items) {
      const target = i.id === row.id || (text && i.split_count === 1 && sameText(i) === text && (choices[i.id]?.label ?? null) === prevLabel);
      if (!target) continue;
      nextChoices[i.id] = choice;
      if (choice) nextChecked.add(i.id);
      else nextChecked.delete(i.id);
    }
    setChoices(nextChoices);
    setChecked(nextChecked);
  };

  const toggle = (id: number) => {
    const next = new Set(checked);
    if (next.has(id)) next.delete(id);
    else if (choices[id]) next.add(id);
    setChecked(next);
  };

  const apply = async () => {
    setSaving(true);
    try {
      const body = {
        items: ready.map((i) => {
          const c = choices[i.id]!;
          return c.type === "transfer" ? { id: i.id, transfer_account_id: c.accountId } : { id: i.id, category_id: c.id };
        }),
      };
      const r = await api<{ updated: number }>("/transactions/categorize", { method: "POST", body });
      setChecked(new Set());
      invalidate();
      notify(t.uncatTitle, t.uncatDone(r.updated));
    } catch (e) {
      notify(t.uncatTitle, (e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (list.error) return <ErrorBox error={list.error} onRetry={list.reload} />;
  if (!list.data) return <Loading />;

  const allReady = items.filter((i) => choices[i.id] && i.split_count === 1);
  const allChecked = allReady.length > 0 && allReady.every((i) => checked.has(i.id));

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: t.uncatTitle }} />
      <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, gap: 10 }}>
        <Text style={{ color: theme.muted, fontSize: 13 }}>{items.length ? t.uncatHint : t.uncatEmpty}</Text>
        {items.length ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: allChecked }}
              onPress={() => setChecked(allChecked ? new Set() : new Set(allReady.map((i) => i.id)))}
              hitSlop={6}
            >
              <Text style={{ color: theme.brand, fontWeight: "600" }}>{allChecked ? t.uncatNone : t.uncatAll}</Text>
            </Pressable>
            <View style={{ flex: 1 }} />
            <Button title={t.uncatApply(ready.length)} onPress={apply} disabled={!ready.length} loading={saving} style={{ paddingHorizontal: 18, minWidth: 150 }} />
          </View>
        ) : null}
      </View>
      <FlatList
        data={items}
        keyExtractor={(i) => String(i.id)}
        extraData={[choices, checked]}
        contentContainerStyle={{ paddingBottom: 40 }}
        renderItem={({ item }) => {
          const choice = choices[item.id];
          const on = checked.has(item.id) && !!choice;
          const suggested = item.suggestion && choice?.label === fromSuggestion(item)?.label;
          const split = item.split_count > 1;
          const checkbox = (
            <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: !choice || split }} onPress={() => toggle(item.id)} hitSlop={8} disabled={!choice || split}>
              <View
                style={{
                  width: 20,
                  height: 20,
                  borderRadius: 5,
                  borderWidth: 1.5,
                  borderColor: on ? theme.brand : theme.border,
                  backgroundColor: on ? theme.brand : "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: !choice || split ? 0.4 : 1,
                }}
              >
                {on ? <Text style={{ color: theme.brandText, fontSize: 13, fontWeight: "800" }}>✓</Text> : null}
              </View>
            </Pressable>
          );
          const categoryButton = split ? (
            <Pressable onPress={() => router.push({ pathname: "/transaction/edit", params: { id: String(item.id) } })}>
              <Text style={{ color: theme.brand }}>{t.uncatSplit}</Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={() => setPicking(item)}
              style={({ hovered }: { hovered?: boolean }) => ({
                borderRadius: 8,
                paddingHorizontal: 10,
                paddingVertical: 6,
                backgroundColor: hovered ? theme.chip : choice ? theme.bg : "transparent",
                borderWidth: 1,
                borderColor: theme.border,
                borderStyle: choice ? "solid" : "dashed",
                alignSelf: desktop ? "stretch" : "flex-start",
              })}
            >
              <Text style={{ color: choice ? theme.text : theme.muted, fontSize: 13 }} numberOfLines={1}>
                {choice ? (choice.type === "transfer" ? `${t.transfer} › ${choice.label}` : choice.label.split(":").join(" › ")) : t.uncatPick}
                {suggested ? (
                  <Text style={{ color: item.suggestion!.confidence === "high" ? theme.positive : theme.muted }}>
                    {"  "}
                    {item.suggestion!.confidence === "high" ? t.uncatSuggested : t.uncatCheck}
                  </Text>
                ) : null}
              </Text>
            </Pressable>
          );
          const description = item.memo ?? item.payee ?? "—";
          const sub = [item.date, item.account_name, item.memo && item.payee ? item.payee : null].filter(Boolean).join(" · ");
          return desktop ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 0.5, borderBottomColor: theme.border }}>
              {checkbox}
              <Text style={{ color: theme.muted, width: 86, fontSize: 13, fontVariant: ["tabular-nums"] }}>{item.date}</Text>
              <Text style={{ color: theme.muted, width: 130, fontSize: 13 }} numberOfLines={1}>{item.account_name}</Text>
              <Text style={{ color: theme.text, flex: 1, fontSize: 13 }} numberOfLines={1}>
                {description}
                {item.memo && item.payee ? <Text style={{ color: theme.muted }}> · {item.payee}</Text> : null}
              </Text>
              <Money cents={item.amount} style={{ width: 100, textAlign: "right", fontSize: 13 }} />
              <View style={{ width: 280 }}>{categoryButton}</View>
            </View>
          ) : (
            <View style={{ flexDirection: "row", gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 0.5, borderBottomColor: theme.border }}>
              <View style={{ paddingTop: 2 }}>{checkbox}</View>
              <View style={{ flex: 1, gap: 6 }}>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Text style={{ color: theme.text, flex: 1, fontSize: 15 }} numberOfLines={1}>{description}</Text>
                  <Money cents={item.amount} />
                </View>
                <Text style={{ color: theme.muted, fontSize: 12 }}>{sub}</Text>
                {categoryButton}
              </View>
            </View>
          );
        }}
      />
      <CategoryPicker
        visible={!!picking}
        onClose={() => setPicking(null)}
        onPick={(c) => {
          if (picking) pick(picking, c);
          setPicking(null);
        }}
        categories={cats.data?.categories ?? []}
        accounts={accts.data?.accounts ?? []}
        excludeAccountId={picking?.account_id}
        kind={picking && picking.amount > 0 ? "income" : "expense"}
        includeAccounts
      />
    </View>
  );
}
