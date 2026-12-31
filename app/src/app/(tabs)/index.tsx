import { router, Stack } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { Bar, BudgetEditor, type BudgetEditing } from "../../components/budget";
import { MonthBars } from "../../components/charts";
import { OptionPicker } from "../../components/pickers";
import { PendingBanner, RemindersBanner, UncategorizedBanner } from "../../components/shared";
import { Button, ErrorBox, Loading } from "../../components/ui";
import { qs } from "../../lib/api";
import { useApp, useFetch } from "../../lib/app-context";
import { useDesktop } from "../../lib/desktop";
import { confirm, notify } from "../../lib/confirm";
import { t } from "../../lib/i18n";
import { formatCents } from "../../lib/money";
import { useTheme, type Theme } from "../../lib/theme";
import type { BudgetItem, BudgetMonth, Category } from "../../lib/types";

type Loose = BudgetMonth["unbudgeted"][number];

const pad = (n: number) => String(n).padStart(2, "0");
const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
const shift = (ym: string, delta: number) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
const longMonth = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  const s = new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const shortMonth = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  const s = new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "short" }).replace(".", "");
  return s.charAt(0).toUpperCase() + s.slice(1);
};
/** Round up to whole hundreds of pesos, for suggested amounts. */
const roundUp = (cents: number) => Math.ceil(cents / 10000) * 10000;


/** Home screen: this month's spending against a fixed monthly budget per category. */
export default function Budget() {
  const theme = useTheme();
  const { api, invalidate } = useApp();
  const desktop = useDesktop();
  const [month, setMonth] = useState(thisMonth);
  const r = useFetch<BudgetMonth>(`/budget${qs({ month })}`);
  // The trend always ends at the current month, so picking a bar doesn't move the chart.
  const trend = useFetch<{ months: { month: string; budget: number; actual: number; unbudgeted: number }[] }>(`/budget/trend`);
  const cats = useFetch<{ categories: Category[] }>("/categories");
  const [editing, setEditing] = useState<BudgetEditing | null>(null);
  const [adding, setAdding] = useState(false);

  const b = r.data;
  const pace = b && b.day > 0 ? b.day / b.days_in_month : null;
  const expenses = useMemo(() => b?.items.filter((i) => i.type === "expense") ?? [], [b]);
  const income = useMemo(() => b?.items.filter((i) => i.type === "income") ?? [], [b]);
  const loose = useMemo(() => b?.unbudgeted.filter((u) => u.type === "expense") ?? [], [b]);

  const addOptions = useMemo(() => {
    const have = new Set(b?.items.map((i) => i.category_id));
    return (cats.data?.categories ?? [])
      .filter((c) => c.active && c.type !== "transfer" && !have.has(c.id))
      .sort((x, y) => (x.type === y.type ? x.path.localeCompare(y.path) : x.type === "expense" ? -1 : 1))
      .map((c) => ({ key: String(c.id), label: c.path, prefix: c.type === "income" ? t.budgetIncome : undefined }));
  }, [cats.data, b]);

  const openLine = (id: number) => router.push({ pathname: "/budget/[id]", params: { id: String(id), month } });

  async function suggest() {
    const picks = loose.filter((u) => u.avg_3m > 0);
    if (!picks.length || !(await confirm(t.budgetSuggest, t.budgetSuggestConfirm(picks.length), t.budgetSuggest, false))) return;
    try {
      for (const u of picks) await api(`/budgets/${u.category_id}`, { method: "PUT", body: { amount: roundUp(u.avg_3m) } });
    } catch (e) {
      notify(t.error, (e as Error).message);
    }
    invalidate();
  }

  if (r.error && !b) return <ErrorBox error={r.error} onRetry={r.reload} />;
  if (!b) return <Loading />;
  const tot = b.totals.expense;
  const left = tot.budget - tot.actual;
  const empty = b.items.length === 0;

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: t.budget }} />
      <ScrollView refreshControl={<RefreshControl refreshing={r.loading} onRefresh={invalidate} tintColor={theme.brand} />} contentContainerStyle={desktop ? { padding: 8, paddingBottom: 60, width: "100%", maxWidth: 1280, alignSelf: "center" } : { paddingBottom: 60 }}>
        <PendingBanner />
        <RemindersBanner />
        <UncategorizedBanner />

        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", paddingTop: 14 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="‹" onPress={() => setMonth(shift(month, -1))} hitSlop={12} style={{ paddingHorizontal: 18 }}>
            <Text style={{ color: theme.brand, fontSize: 24 }}>‹</Text>
          </Pressable>
          <Pressable onPress={() => setMonth(thisMonth())} style={{ minWidth: 170, alignItems: "center" }}>
            <Text style={{ color: theme.text, fontSize: 17, fontWeight: "600" }}>{longMonth(month)}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="›" onPress={() => setMonth(shift(month, 1))} hitSlop={12} style={{ paddingHorizontal: 18 }}>
            <Text style={{ color: theme.brand, fontSize: 24 }}>›</Text>
          </Pressable>
        </View>

        {empty ? (
          <View style={{ margin: 16, padding: 18, borderRadius: 14, backgroundColor: theme.card, borderWidth: 0.5, borderColor: theme.border }}>
            <Text style={{ color: theme.text, fontSize: 15, lineHeight: 21 }}>{t.budgetEmpty}</Text>
            {loose.some((u) => u.avg_3m > 0) ? <Button title={t.budgetSuggest} onPress={suggest} style={{ marginTop: 16 }} /> : null}
            <Button title={t.budgetAdd} kind="secondary" onPress={() => setAdding(true)} style={{ marginTop: 8 }} />
          </View>
        ) : (
          <View style={{ flexDirection: desktop ? "row" : "column", alignItems: desktop ? "stretch" : undefined }}>
          <View style={{ margin: 12, marginBottom: desktop ? 12 : 0, padding: 16, borderRadius: 14, backgroundColor: theme.card, borderWidth: 0.5, borderColor: theme.border, flex: desktop ? 1 : undefined }}>
            <Text style={{ color: theme.muted, fontSize: 13 }}>{t.budgetExpenses}</Text>
            <Text style={{ color: left < 0 ? theme.negative : theme.text, fontSize: 30, fontWeight: "800", marginTop: 2 }}>
              {left < 0 ? t.budgetOver(formatCents(-left)) : t.budgetLeft(formatCents(left))}
            </Text>
            <Text style={{ color: theme.muted, fontSize: 14, marginTop: 2, marginBottom: 10 }}>{t.budgetSpent(formatCents(tot.actual), formatCents(tot.budget))}</Text>
            <Bar theme={theme} actual={tot.actual} budget={tot.budget} pace={pace} height={10} />
            {pace !== null && pace < 1 ? <Text style={{ color: theme.muted, fontSize: 12, marginTop: 6 }}>{t.budgetPaceHint}</Text> : null}
            {tot.unbudgeted > 0 ? <Text style={{ color: theme.muted, fontSize: 13, marginTop: 8 }}>{t.budgetUnbudgetedTotal(formatCents(tot.unbudgeted))}</Text> : null}
          </View>
          <View style={{ margin: 12, padding: 16, borderRadius: 14, backgroundColor: theme.card, borderWidth: 0.5, borderColor: theme.border, flex: desktop ? 1.3 : undefined }}>
            <Text style={{ color: theme.muted, fontSize: 13, marginBottom: 10 }}>{t.budgetTrendTitle}</Text>
            <MonthBars
              height={desktop ? 120 : 110}
              points={(trend.data?.months ?? []).map((m) => ({ key: m.month, label: longMonth(m.month), axisLabel: shortMonth(m.month), value: m.actual }))}
              reference={tot.budget}
              referenceLabel={t.budgetRef(formatCents(tot.budget))}
              selectedKey={month}
              onSelect={setMonth}
            />
          </View>
          </View>
        )}

        {desktop ? (
          <BudgetTable expenses={expenses} income={income} loose={loose} pace={pace} onOpen={openLine} onAdd={empty ? undefined : () => setAdding(true)} />
        ) : (
          <>
          {expenses.map((i) => (
            <BudgetRow key={i.category_id} item={i} pace={pace} theme={theme} onPress={() => openLine(i.category_id)} />
          ))}

          {income.length ? <Header theme={theme} title={t.budgetIncome} /> : null}
          {income.map((i) => (
            <BudgetRow key={i.category_id} item={i} pace={pace} theme={theme} onPress={() => openLine(i.category_id)} />
          ))}

          {!empty ? (
            <Pressable accessibilityRole="button" onPress={() => setAdding(true)} style={{ padding: 16, alignItems: "center" }}>
              <Text style={{ color: theme.brand, fontSize: 15 }}>+ {t.budgetAdd}</Text>
            </Pressable>
          ) : null}

          {loose.length ? <Header theme={theme} title={t.budgetUnbudgeted} /> : null}
          {loose.map((u) => (
            <Pressable
              key={u.category_id}
              onPress={() => openLine(u.category_id)}
              style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 11, opacity: pressed ? 0.6 : 1 })}
            >
              <Text style={{ color: theme.text, flex: 1, fontSize: 15 }} numberOfLines={1}>
                {u.category}
              </Text>
              <Text style={{ color: theme.muted, fontSize: 15, marginRight: 10 }}>{formatCents(u.actual)}</Text>
              <Text style={{ color: theme.brand, fontSize: 20 }}>›</Text>
            </Pressable>
          ))}
          </>
        )}
      </ScrollView>

      <OptionPicker
        visible={adding}
        title={t.budgetAdd}
        options={addOptions}
        onClose={() => setAdding(false)}
        onPick={(o) => {
          setAdding(false);
          const id = Number(o.key);
          const u = b.unbudgeted.find((x) => x.category_id === id);
          setEditing({ category_id: id, category: o.label, avg_3m: u?.avg_3m ?? 0 });
        }}
      />
      {editing ? <BudgetEditor key={editing.category_id} editing={editing} onClose={() => setEditing(null)} /> : null}
    </View>
  );
}

function Header({ theme, title }: { theme: Theme; title: string }) {
  return (
    <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5, paddingHorizontal: 16, paddingTop: 22, paddingBottom: 4 }}>
      {title}
    </Text>
  );
}

function BudgetRow({ item, pace, theme, onPress }: { item: BudgetItem; pace: number | null; theme: Theme; onPress: () => void }) {
  const income = item.type === "income";
  const note = income
    ? item.remaining > 0
      ? t.budgetToGo(formatCents(item.remaining))
      : t.budgetOver(formatCents(-item.remaining))
    : item.remaining >= 0
      ? t.budgetLeft(formatCents(item.remaining))
      : t.budgetOver(formatCents(-item.remaining));
  const noteColor = income ? theme.muted : item.remaining < 0 ? theme.negative : theme.muted;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => ({ paddingHorizontal: 16, paddingVertical: 10, opacity: pressed ? 0.6 : 1 })}>
      <View style={{ flexDirection: "row", alignItems: "baseline", marginBottom: 6 }}>
        <Text style={{ color: theme.text, fontSize: 15, fontWeight: "600", flex: 1 }} numberOfLines={1}>
          {item.category}
        </Text>
        <Text style={{ color: theme.text, fontSize: 14 }}>{t.budgetSpent(formatCents(item.actual), formatCents(item.budget))}</Text>
      </View>
      <Bar theme={theme} actual={item.actual} budget={item.budget} pace={pace} income={income} />
      <Text style={{ color: noteColor, fontSize: 12, marginTop: 4 }}>{note}</Text>
    </Pressable>
  );
}


const COL = { budget: 120, actual: 120, left: 140 };

/** Desktop: the budget as a table, Quicken style (category, progress, budget, actual, left), one click to the detail. */
function BudgetTable({
  expenses,
  income,
  loose,
  pace,
  onOpen,
  onAdd,
}: {
  expenses: BudgetItem[];
  income: BudgetItem[];
  loose: Loose[];
  pace: number | null;
  onOpen: (id: number) => void;
  onAdd?: () => void;
}) {
  const theme = useTheme();
  const cell = { fontSize: 13, fontVariant: ["tabular-nums" as const], textAlign: "right" as const };
  const head = (title: string, last: string) => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 16, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: theme.chip }}>
      <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "700", letterSpacing: 0.5, flex: 1 }}>{title.toUpperCase()}</Text>
      <View style={{ flex: 1.3 }} />
      <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "700", width: COL.budget, textAlign: "right" }}>{t.tableBudget}</Text>
      <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "700", width: COL.actual, textAlign: "right" }}>{t.tableActual}</Text>
      <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "700", width: COL.left, textAlign: "right" }}>{last}</Text>
    </View>
  );
  const row = (i: BudgetItem) => {
    const isIncome = i.type === "income";
    const over = !isIncome && i.remaining < 0;
    return (
      <Pressable
        key={i.category_id}
        accessibilityRole="link"
        onPress={() => onOpen(i.category_id)}
        style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 16,
          paddingHorizontal: 16,
          paddingVertical: 10,
          borderTopWidth: 0.5,
          borderTopColor: theme.border,
          backgroundColor: hovered ? theme.bg : "transparent",
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <Text style={{ color: theme.text, fontSize: 14, flex: 1 }} numberOfLines={1}>
          {i.category}
        </Text>
        <View style={{ flex: 1.3 }}>
          <Bar theme={theme} actual={i.actual} budget={i.budget} pace={pace} income={isIncome} />
        </View>
        <Text style={[cell, { color: theme.muted, width: COL.budget }]}>{formatCents(i.budget)}</Text>
        <Text style={[cell, { color: theme.text, width: COL.actual }]}>{formatCents(i.actual)}</Text>
        <Text style={[cell, { color: over ? theme.negative : theme.text, width: COL.left, fontWeight: "600" }]}>
          {isIncome ? formatCents(Math.max(0, i.remaining)) : over ? `−${formatCents(-i.remaining)}` : formatCents(i.remaining)}
        </Text>
      </Pressable>
    );
  };
  const total = (items: BudgetItem[]) => {
    const budget = items.reduce((s, i) => s + i.budget, 0);
    const actual = items.reduce((s, i) => s + i.actual, 0);
    return (
      <View style={{ flexDirection: "row", gap: 16, paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: 1, borderTopColor: theme.border }}>
        <Text style={{ color: theme.text, fontSize: 14, fontWeight: "700", flex: 1 }}>{t.tableTotal}</Text>
        <View style={{ flex: 1.3 }} />
        <Text style={[cell, { color: theme.text, width: COL.budget, fontWeight: "700" }]}>{formatCents(budget)}</Text>
        <Text style={[cell, { color: theme.text, width: COL.actual, fontWeight: "700" }]}>{formatCents(actual)}</Text>
        <Text style={[cell, { color: budget - actual < 0 && items[0]?.type === "expense" ? theme.negative : theme.text, width: COL.left, fontWeight: "700" }]}>
          {formatCents(budget - actual)}
        </Text>
      </View>
    );
  };
  return (
    <View style={{ marginHorizontal: 12, marginTop: 4, borderRadius: 14, backgroundColor: theme.card, borderWidth: 0.5, borderColor: theme.border, overflow: "hidden" }}>
      {expenses.length ? (
        <>
          {head(t.budgetExpenses, t.tableLeft)}
          {expenses.map(row)}
          {total(expenses)}
        </>
      ) : null}
      {income.length ? (
        <>
          {head(t.budgetIncome, t.tableToGo)}
          {income.map(row)}
          {total(income)}
        </>
      ) : null}
      {onAdd ? (
        <Pressable accessibilityRole="button" onPress={onAdd} style={{ paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: 0.5, borderTopColor: theme.border }}>
          <Text style={{ color: theme.brand, fontSize: 14 }}>+ {t.budgetAdd}</Text>
        </Pressable>
      ) : null}
      {loose.length ? (
        <>
          <View style={{ flexDirection: "row", gap: 16, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: theme.chip }}>
            <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "700", letterSpacing: 0.5, flex: 1 }}>{t.budgetUnbudgeted.toUpperCase()}</Text>
            <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "700", width: COL.actual, textAlign: "right" }}>{t.tableAvg3}</Text>
            <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "700", width: COL.left, textAlign: "right" }}>{t.tableActual}</Text>
          </View>
          {loose.map((u) => (
            <Pressable
              key={u.category_id}
              accessibilityRole="link"
              onPress={() => onOpen(u.category_id)}
              style={({ hovered }: { hovered?: boolean }) => ({
                flexDirection: "row",
                gap: 16,
                paddingHorizontal: 16,
                paddingVertical: 9,
                borderTopWidth: 0.5,
                borderTopColor: theme.border,
                backgroundColor: hovered ? theme.bg : "transparent",
              })}
            >
              <Text style={{ color: theme.text, fontSize: 14, flex: 1 }} numberOfLines={1}>
                {u.category}
              </Text>
              <Text style={[cell, { color: theme.muted, width: COL.actual }]}>{formatCents(u.avg_3m)}</Text>
              <Text style={[cell, { color: theme.text, width: COL.left }]}>{formatCents(u.actual)}</Text>
            </Pressable>
          ))}
        </>
      ) : null}
    </View>
  );
}
