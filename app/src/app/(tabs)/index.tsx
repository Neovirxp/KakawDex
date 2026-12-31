import { router, Stack } from "expo-router";
import { useMemo, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { OptionPicker } from "../../components/pickers";
import { PendingBanner, RemindersBanner, UncategorizedBanner } from "../../components/shared";
import { Button, ErrorBox, Loading } from "../../components/ui";
import { qs } from "../../lib/api";
import { useApp, useFetch } from "../../lib/app-context";
import { confirm, notify } from "../../lib/confirm";
import { t } from "../../lib/i18n";
import { centsToInput, formatCents, parseAmount, tidyAmountText } from "../../lib/money";
import { useTheme, type Theme } from "../../lib/theme";
import type { BudgetItem, BudgetMonth, Category } from "../../lib/types";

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
/** Round up to whole hundreds of pesos, for suggested amounts. */
const roundUp = (cents: number) => Math.ceil(cents / 10000) * 10000;

type Editing = { category_id: number; category: string; budget?: number; avg_3m: number };

/** Home screen: this month's spending against a fixed monthly budget per category. */
export default function Budget() {
  const theme = useTheme();
  const { api, invalidate } = useApp();
  const [month, setMonth] = useState(thisMonth);
  const r = useFetch<BudgetMonth>(`/budget${qs({ month })}`);
  const cats = useFetch<{ categories: Category[] }>("/categories");
  const [editing, setEditing] = useState<Editing | null>(null);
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
      <ScrollView refreshControl={<RefreshControl refreshing={r.loading} onRefresh={invalidate} tintColor={theme.brand} />} contentContainerStyle={{ paddingBottom: 60 }}>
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
          <View style={{ margin: 12, padding: 16, borderRadius: 14, backgroundColor: theme.card, borderWidth: 0.5, borderColor: theme.border }}>
            <Text style={{ color: theme.muted, fontSize: 13 }}>{t.budgetExpenses}</Text>
            <Text style={{ color: left < 0 ? theme.negative : theme.text, fontSize: 30, fontWeight: "800", marginTop: 2 }}>
              {left < 0 ? t.budgetOver(formatCents(-left)) : t.budgetLeft(formatCents(left))}
            </Text>
            <Text style={{ color: theme.muted, fontSize: 14, marginTop: 2, marginBottom: 10 }}>{t.budgetSpent(formatCents(tot.actual), formatCents(tot.budget))}</Text>
            <Bar theme={theme} actual={tot.actual} budget={tot.budget} pace={pace} height={10} />
            {pace !== null && pace < 1 ? <Text style={{ color: theme.muted, fontSize: 12, marginTop: 6 }}>{t.budgetPaceHint}</Text> : null}
            {tot.unbudgeted > 0 ? <Text style={{ color: theme.muted, fontSize: 13, marginTop: 8 }}>{t.budgetUnbudgetedTotal(formatCents(tot.unbudgeted))}</Text> : null}
          </View>
        )}

        {expenses.map((i) => (
          <BudgetRow key={i.category_id} item={i} pace={pace} theme={theme} onPress={() => setEditing(i)} />
        ))}

        {income.length ? <Header theme={theme} title={t.budgetIncome} /> : null}
        {income.map((i) => (
          <BudgetRow key={i.category_id} item={i} pace={pace} theme={theme} onPress={() => setEditing(i)} />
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
            onPress={() => setEditing(u)}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 11, opacity: pressed ? 0.6 : 1 })}
          >
            <Text style={{ color: theme.text, flex: 1, fontSize: 15 }} numberOfLines={1}>
              {u.category}
            </Text>
            <Text style={{ color: theme.muted, fontSize: 15, marginRight: 10 }}>{formatCents(u.actual)}</Text>
            <Text style={{ color: theme.brand, fontSize: 20 }}>+</Text>
          </Pressable>
        ))}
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
      {editing ? <BudgetEditor key={editing.category_id} editing={editing} month={b} onClose={() => setEditing(null)} /> : null}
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

/** Progress bar. For spending: red over budget, amber ahead of the month's pace, green otherwise. */
function Bar({ theme, actual, budget, pace, height = 6, income }: { theme: Theme; actual: number; budget: number; pace: number | null; height?: number; income?: boolean }) {
  const ratio = budget > 0 ? Math.max(0, actual / budget) : 0;
  const color = income ? theme.positive : ratio > 1 ? theme.negative : pace !== null && pace < 1 && ratio > pace + 0.1 ? theme.warning : theme.positive;
  return (
    <View style={{ height, borderRadius: height / 2, backgroundColor: theme.chip, overflow: "hidden" }}>
      <View style={{ width: `${Math.min(1, ratio) * 100}%`, height, borderRadius: height / 2, backgroundColor: color }} />
      {pace !== null && pace < 1 ? <View style={{ position: "absolute", left: `${pace * 100}%`, top: 0, bottom: 0, width: 2, backgroundColor: theme.text, opacity: 0.45 }} /> : null}
    </View>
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

function BudgetEditor({ editing, month, onClose }: { editing: Editing; month: BudgetMonth; onClose: () => void }) {
  const theme = useTheme();
  const { api, invalidate } = useApp();
  const [text, setText] = useState(editing.budget ? centsToInput(editing.budget) : "");
  const [saving, setSaving] = useState(false);

  async function run(fn: () => Promise<unknown>) {
    setSaving(true);
    try {
      await fn();
      invalidate();
      onClose();
    } catch (e) {
      notify(t.error, (e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  const save = () => {
    const cents = parseAmount(text);
    if (!cents || cents <= 0) return notify(t.error, t.budgetAmount);
    run(() => api(`/budgets/${editing.category_id}`, { method: "PUT", body: { amount: Math.abs(cents) } }));
  };
  const remove = async () => {
    if (await confirm(t.budgetRemove, t.budgetRemoveConfirm(editing.category), t.budgetRemove)) run(() => api(`/budgets/${editing.category_id}`, { method: "DELETE" }));
  };

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", padding: 16 }}>
            <Text style={{ color: theme.text, fontSize: 18, fontWeight: "600", flex: 1 }} numberOfLines={2}>
              {editing.category}
            </Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <Text style={{ color: theme.brand, fontSize: 16 }}>{t.cancel}</Text>
            </Pressable>
          </View>
          <View style={{ paddingHorizontal: 16 }}>
            <Text style={{ color: theme.muted, fontSize: 13, marginBottom: 4 }}>{t.budgetAmount}</Text>
            <View style={{ flexDirection: "row", alignItems: "center", borderRadius: 10, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.card, paddingHorizontal: 12 }}>
              <Text style={{ color: theme.muted, fontSize: 22 }}>$</Text>
              <TextInput
                accessibilityLabel={t.budgetAmount}
                value={text}
                onChangeText={setText}
                onBlur={() => setText(tidyAmountText(text))}
                keyboardType="decimal-pad"
                autoFocus={!editing.budget}
                placeholder="0.00"
                placeholderTextColor={theme.muted}
                style={{ flex: 1, height: 52, fontSize: 22, color: theme.text, marginLeft: 6 }}
              />
            </View>
            {editing.avg_3m > 0 ? (
              <View style={{ flexDirection: "row", alignItems: "center", marginTop: 10 }}>
                <Text style={{ color: theme.muted, fontSize: 14, flex: 1 }}>{t.budgetAvg(formatCents(editing.avg_3m))}</Text>
                <Pressable accessibilityRole="button" onPress={() => setText(centsToInput(roundUp(editing.avg_3m)))} hitSlop={8}>
                  <Text style={{ color: theme.brand, fontSize: 14 }}>{t.budgetUseAvg}</Text>
                </Pressable>
              </View>
            ) : null}
            <Button title={t.save} onPress={save} loading={saving} style={{ marginTop: 24 }} />
            {editing.budget ? <Button title={t.budgetRemove} kind="danger" onPress={remove} style={{ marginTop: 8 }} /> : null}
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                onClose();
                router.push({ pathname: "/report/transactions", params: { title: editing.category, category_id: String(editing.category_id), from: month.from, to: month.to } });
              }}
              style={{ padding: 16, alignItems: "center" }}
            >
              <Text style={{ color: theme.brand }}>{t.budgetSeeTransactions}</Text>
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}
