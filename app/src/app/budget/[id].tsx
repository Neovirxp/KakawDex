import { router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Bar, BudgetEditor, type BudgetEditing } from "../../components/budget";
import { MonthBars } from "../../components/charts";
import { Button, ErrorBox, Loading, Money } from "../../components/ui";
import { qs } from "../../lib/api";
import { useFetch } from "../../lib/app-context";
import { useDesktop } from "../../lib/desktop";
import { t } from "../../lib/i18n";
import { formatCents } from "../../lib/money";
import { useTheme } from "../../lib/theme";
import type { BudgetLine } from "../../lib/types";

const monthLabel = (ym: string, style: "long" | "short") => {
  const [y, m] = ym.split("-").map(Number);
  const s = new Date(y, m - 1, 1).toLocaleDateString(undefined, style === "long" ? { month: "long", year: "numeric" } : { month: "short" });
  return s.charAt(0).toUpperCase() + s.slice(1).replace(".", "");
};

/** One budget line for a month: how it's going, what it's made of, the transactions behind it and its trend. */
export default function BudgetLineScreen() {
  const p = useLocalSearchParams<{ id: string; month?: string }>();
  const theme = useTheme();
  const desktop = useDesktop();
  const [month, setMonth] = useState(p.month);
  const r = useFetch<BudgetLine>(`/budget/${p.id}${qs({ month })}`);
  const [part, setPart] = useState<number | null>(null);
  const [editing, setEditing] = useState<BudgetEditing | null>(null);
  const b = r.data;

  const shown = useMemo(() => (b ? (part ? b.transactions.filter((x) => x.category_id === part) : b.transactions) : []), [b, part]);
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  if (!b) return <Loading />;

  const income = b.type === "income";
  const prior = b.months.slice(-4, -1);
  const avg3 = Math.round(prior.reduce((s, m) => s + m.actual, 0) / Math.max(1, prior.length));
  const now = new Date();
  const current = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const pace = b.month === current ? now.getDate() / new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() : null;

  const summary = (
    <View style={{ padding: 16, borderRadius: 14, backgroundColor: theme.card, borderWidth: 0.5, borderColor: theme.border, flex: desktop ? 1 : undefined }}>
      <Text style={{ color: theme.muted, fontSize: 13 }}>{monthLabel(b.month, "long")}</Text>
      {b.budget != null && b.remaining != null ? (
        <>
          <Text style={{ color: !income && b.remaining < 0 ? theme.negative : theme.text, fontSize: 28, fontWeight: "800", marginTop: 2 }}>
            {income
              ? b.remaining > 0
                ? t.budgetToGo(formatCents(b.remaining))
                : t.budgetOver(formatCents(-b.remaining))
              : b.remaining >= 0
                ? t.budgetLeft(formatCents(b.remaining))
                : t.budgetOver(formatCents(-b.remaining))}
          </Text>
          <Text style={{ color: theme.muted, fontSize: 14, marginTop: 2, marginBottom: 10 }}>{t.budgetSpent(formatCents(b.actual), formatCents(b.budget))}</Text>
          <Bar theme={theme} actual={b.actual} budget={b.budget} pace={pace} height={10} income={income} />
        </>
      ) : (
        <Text style={{ color: theme.text, fontSize: 28, fontWeight: "800", marginTop: 2 }}>
          {income ? t.budgetReceived(formatCents(b.actual)) : t.budgetSpentOnly(formatCents(b.actual))}
        </Text>
      )}
      <Text style={{ color: theme.muted, fontSize: 13, marginTop: 10 }}>{t.budgetAvg(formatCents(avg3))}</Text>
      <Button
        title={b.budget != null ? t.budgetEdit : t.budgetSet}
        kind="secondary"
        onPress={() => setEditing({ category_id: b.category_id, category: b.category, budget: b.budget, avg_3m: avg3 })}
        style={{ marginTop: 14 }}
      />
    </View>
  );

  const trend = (
    <View style={{ padding: 16, borderRadius: 14, backgroundColor: theme.card, borderWidth: 0.5, borderColor: theme.border, flex: desktop ? 1.4 : undefined }}>
      <Text style={{ color: theme.muted, fontSize: 13, marginBottom: 10 }}>{t.budgetTrend}</Text>
      <MonthBars
        points={b.months.map((m) => ({ key: m.month, label: monthLabel(m.month, "long"), axisLabel: monthLabel(m.month, "short"), value: m.actual }))}
        reference={b.budget}
        referenceLabel={b.budget != null ? t.budgetRef(formatCents(b.budget)) : undefined}
        selectedKey={b.month}
        onSelect={(m) => {
          setPart(null);
          setMonth(m);
        }}
      />
    </View>
  );

  const rowStyle = (active: boolean) => ({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => ({
    flexDirection: "row" as const,
    alignItems: "center" as const,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 8,
    backgroundColor: active ? theme.chip : hovered ? theme.bg : "transparent",
    opacity: pressed ? 0.6 : 1,
  });

  const parts = (
    <View style={{ width: desktop ? 320 : undefined, gap: 4 }}>
      <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 4, paddingHorizontal: 12 }}>{t.budgetCovers}</Text>
      <Pressable onPress={() => setPart(null)} style={rowStyle(part === null)}>
        <Text style={{ color: theme.text, flex: 1, fontWeight: "600" }}>{t.budgetAllParts}</Text>
        <Text style={{ color: theme.text, fontVariant: ["tabular-nums"], fontWeight: "600" }}>{formatCents(b.actual)}</Text>
      </Pressable>
      {b.parts.map((x) => (
        <Pressable key={x.category_id} onPress={() => setPart(part === x.category_id ? null : x.category_id)} style={rowStyle(part === x.category_id)}>
          <Text style={{ color: theme.text, flex: 1 }} numberOfLines={1}>
            {x.category_id === b.category_id ? x.category : x.category.slice(b.category.length + 1)}
          </Text>
          <Text style={{ color: theme.text, fontVariant: ["tabular-nums"] }}>{formatCents(x.actual)}</Text>
        </Pressable>
      ))}
      {b.sub_budgets.length ? (
        <>
          <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5, marginTop: 16, marginBottom: 4, paddingHorizontal: 12 }}>
            {t.budgetSubBudgets}
          </Text>
          {b.sub_budgets.map((x) => (
            <Pressable key={x.category_id} onPress={() => router.push({ pathname: "/budget/[id]", params: { id: String(x.category_id), month: b.month } })} style={rowStyle(false)}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text }} numberOfLines={1}>{x.category.slice(b.category.length + 1)}</Text>
                <Text style={{ color: theme.muted, fontSize: 12 }}>{t.budgetSpent(formatCents(x.actual), formatCents(x.own_budget))}</Text>
              </View>
              <Text style={{ color: theme.brand, fontSize: 18 }}>›</Text>
            </Pressable>
          ))}
        </>
      ) : null}
    </View>
  );

  const transactions = (
    <View style={{ flex: 1, borderRadius: 14, backgroundColor: theme.card, borderWidth: 0.5, borderColor: theme.border, overflow: "hidden" }}>
      {shown.length ? (
        shown.map((x) => {
          const title = x.payee ?? x.memo ?? "—";
          const sub = [x.payee && x.memo ? x.memo : null, x.account_name, part === null && x.category_id !== b.category_id ? x.category.slice(b.category.length + 1) : null]
            .filter(Boolean)
            .join(" · ");
          return (
            <Pressable
              key={`${x.id}-${x.category_id}-${x.amount}`}
              onPress={() => router.push({ pathname: "/transaction/edit", params: { id: String(x.id) } })}
              style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderBottomWidth: 0.5,
                borderBottomColor: theme.border,
                backgroundColor: hovered ? theme.bg : "transparent",
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <Text style={{ color: theme.muted, fontSize: 13, width: 84, fontVariant: ["tabular-nums"] }}>{x.date}</Text>
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontSize: 14 }} numberOfLines={1}>
                  {title}
                  {x.split_count > 1 ? <Text style={{ color: theme.muted }}> ⑂</Text> : null}
                </Text>
                {sub ? <Text style={{ color: theme.muted, fontSize: 12 }} numberOfLines={1}>{sub}</Text> : null}
              </View>
              <Money cents={x.amount} style={{ fontSize: 14 }} />
            </Pressable>
          );
        })
      ) : (
        <Text style={{ color: theme.muted, padding: 16 }}>{t.budgetNoTx}</Text>
      )}
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: b.category }} />
      <ScrollView contentContainerStyle={{ padding: desktop ? 20 : 12, gap: 16, paddingBottom: 40 }}>
        <View style={{ flexDirection: desktop ? "row" : "column", gap: 16 }}>
          {summary}
          {trend}
        </View>
        <View style={{ flexDirection: desktop ? "row" : "column", gap: 16, alignItems: desktop ? "flex-start" : "stretch" }}>
          {parts}
          <View style={{ flex: desktop ? 1 : undefined, alignSelf: "stretch" }}>{transactions}</View>
        </View>
      </ScrollView>
      {editing ? <BudgetEditor key={editing.category_id} editing={editing} onClose={() => setEditing(null)} /> : null}
    </View>
  );
}
