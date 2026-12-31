import * as Crypto from "expo-crypto";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { DateField, toIso } from "../../components/DateField";
import { AccountPicker, CategoryPicker, OptionPicker, type CategoryChoice } from "../../components/pickers";
import { lineCents, newLine, SplitEditor, type SplitLine } from "../../components/SplitEditor";
import { Button, ErrorBox, Field, Loading, PickerRow, Segmented } from "../../components/ui";
import { useApp, useFetch } from "../../lib/app-context";
import { NetworkError, qs } from "../../lib/api";
import { confirm, notify } from "../../lib/confirm";
import { FREQUENCIES, frequencyLabel } from "../../lib/frequency";
import { t } from "../../lib/i18n";
import { centsToInput, formatCents, parseAmount, tidyAmountText } from "../../lib/money";
import { enqueue } from "../../lib/queue";
import type { Account, Category, Frequency, Payee, Schedule, Status, Transaction, TransactionInput } from "../../lib/types";
import { useDesktop } from "../../lib/desktop";
import { useTheme } from "../../lib/theme";

type Mode = "expense" | "income" | "transfer";

/** The same form records a transaction, edits a recurring reminder, or enters one occurrence of it. */
type Purpose = { kind: "transaction" } | { kind: "schedule"; schedule?: Schedule } | { kind: "enter"; schedule: Schedule };

/** A reminder shown as the transaction it would create. */
function scheduleAsTransaction(s: Schedule): Transaction {
  return {
    id: 0,
    account_id: s.account_id,
    account_name: s.account_name,
    date: s.next_date,
    amount: s.amount,
    payee: s.payee,
    memo: s.memo,
    check_number: null,
    status: "uncleared",
    is_investment: false,
    security: null,
    units: null,
    client_id: null,
    splits: s.splits,
  };
}

export default function EditTransaction() {
  const params = useLocalSearchParams<{ id?: string; account_id?: string; schedule_id?: string; schedule_action?: "edit" | "enter"; new_schedule?: string }>();
  const editingId = params.id ? Number(params.id) : null;
  const scheduleId = params.schedule_id ? Number(params.schedule_id) : null;
  const accounts = useFetch<{ accounts: Account[] }>("/accounts");
  const categories = useFetch<{ categories: Category[] }>("/categories");
  const existing = useFetch<Transaction>(editingId ? `/transactions/${editingId}` : null);
  const schedule = useFetch<Schedule>(scheduleId ? `/schedules/${scheduleId}` : null);

  const error = accounts.error || categories.error || existing.error || schedule.error;
  if (error) return <ErrorBox error={error} onRetry={() => (accounts.reload(), categories.reload(), existing.reload(), schedule.reload())} />;
  if (!accounts.data || !categories.data || (editingId && !existing.data) || (scheduleId && !schedule.data)) return <Loading />;

  const purpose: Purpose =
    scheduleId && schedule.data
      ? params.schedule_action === "enter"
        ? { kind: "enter", schedule: schedule.data }
        : { kind: "schedule", schedule: schedule.data }
      : params.new_schedule
        ? { kind: "schedule" }
        : { kind: "transaction" };
  const prefill = existing.data ?? (schedule.data ? scheduleAsTransaction(schedule.data) : undefined);

  const list = accounts.data.accounts;
  const defaultAccountId =
    (params.account_id ? Number(params.account_id) : null) ??
    // otherwise the most used everyday account
    ([...list].filter((a) => a.active && ["cash", "bank", "credit"].includes(a.kind)).sort((a, b) => b.transaction_count - a.transaction_count)[0] ??
      list.find((a) => a.active))?.id ??
    null;
  return <TransactionForm key={`${purpose.kind}-${editingId ?? scheduleId ?? "new"}`} tx={prefill} purpose={purpose} accounts={list} categories={categories.data.categories} defaultAccountId={defaultAccountId} />;
}

/** Form state derived once from the transaction being edited (or empty for a new one). */
function initialState(tx: Transaction | undefined, defaultAccountId: number | null) {
  const base = {
    mode: "expense" as Mode,
    transferOut: true,
    amountText: "",
    payee: "",
    choice: null as CategoryChoice | null,
    accountId: defaultAccountId,
    date: toIso(new Date()),
    memo: "",
    status: "uncleared" as Status,
    lockedSplits: null as TransactionInput["splits"] | null,
    lines: null as SplitLine[] | null,
  };
  if (!tx) return base;
  const s = tx.splits[0];
  const common = { ...base, accountId: tx.account_id, date: tx.date, payee: tx.payee ?? "", memo: tx.memo ?? "", status: tx.status, amountText: centsToInput(tx.amount) };
  if (tx.splits.length > 1 && !tx.is_investment) {
    return {
      ...common,
      mode: (tx.amount > 0 ? "income" : "expense") as Mode,
      lines: tx.splits.map((x) => ({
        ...newLine(x.amount < 0, x.amount),
        memo: x.memo ?? "",
        choice: x.transfer_account_id
          ? ({ type: "transfer", accountId: x.transfer_account_id, label: x.transfer_account_name ?? "" } as CategoryChoice)
          : x.category_id
            ? ({ type: "category", id: x.category_id, label: x.category ?? "" } as CategoryChoice)
            : null,
      })),
    };
  }
  if (tx.is_investment) {
    return { ...common, lockedSplits: tx.splits.map(({ amount, category_id, transfer_account_id, memo }) => ({ amount, category_id, transfer_account_id, memo })) };
  }
  if (s?.transfer_account_id) {
    return { ...common, mode: "transfer" as Mode, transferOut: tx.amount <= 0, choice: { type: "transfer", accountId: s.transfer_account_id, label: s.transfer_account_name ?? "" } as CategoryChoice };
  }
  return {
    ...common,
    mode: (tx.amount > 0 ? "income" : "expense") as Mode,
    choice: s?.category_id ? ({ type: "category", id: s.category_id, label: s.category ?? "" } as CategoryChoice) : null,
  };
}

function TransactionForm({
  tx,
  purpose,
  accounts,
  categories,
  defaultAccountId,
}: {
  tx?: Transaction;
  purpose: Purpose;
  accounts: Account[];
  categories: Category[];
  defaultAccountId: number | null;
}) {
  const editingId = purpose.kind === "transaction" && tx?.id ? tx.id : null;
  const editingSchedule = purpose.kind === "schedule" ? purpose.schedule : undefined;
  const isNew = purpose.kind === "transaction" ? !editingId : purpose.kind === "schedule" && !editingSchedule;
  const theme = useTheme();
  const desktop = useDesktop();
  const { api, invalidate, refreshQueue } = useApp();
  const [init] = useState(() => initialState(tx, defaultAccountId));

  const [mode, setMode] = useState<Mode>(init.mode);
  const [transferOut, setTransferOut] = useState(init.transferOut);
  const [amountText, setAmountText] = useState(init.amountText);
  const [payee, setPayee] = useState(init.payee);
  const [choice, setChoice] = useState<CategoryChoice | null>(init.choice);
  const [accountId, setAccountId] = useState<number | null>(init.accountId);
  const [date, setDate] = useState(init.date);
  const [memo, setMemo] = useState(init.memo);
  const [status, setStatus] = useState<Status>(init.status);
  const lockedSplits = init.lockedSplits;
  const [lines, setLines] = useState<SplitLine[] | null>(init.lines);
  const [picker, setPicker] = useState<"category" | "account" | "frequency" | null>(null);
  const [payeeFocused, setPayeeFocused] = useState(false);
  const [fetchedSuggestions, setFetchedSuggestions] = useState<Payee[]>([]);
  const [frequency, setFrequency] = useState<Frequency>(editingSchedule?.frequency ?? "monthly");
  const [endDate, setEndDate] = useState<string | null>(editingSchedule?.end_date ?? null);
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);

  // Payee autocomplete (state is only set from the async response).
  const payeeQuery = payeeFocused ? payee.trim() : "";
  useEffect(() => {
    if (!payeeQuery) return;
    const h = setTimeout(() => {
      api<{ payees: Payee[] }>(`/payees${qs({ q: payeeQuery, limit: 6 })}`)
        .then((r) => setFetchedSuggestions(r.payees.filter((p) => p.name.toLowerCase() !== payeeQuery.toLowerCase() || r.payees.length > 1)))
        .catch(() => setFetchedSuggestions([]));
    }, 200);
    return () => clearTimeout(h);
  }, [payeeQuery, api]);
  const suggestions = payeeQuery ? fetchedSuggestions : [];

  function pickPayee(p: Payee) {
    setPayee(p.name);
    setFetchedSuggestions([]);
    setPayeeFocused(false);
    // Memorized payee: reuse last time's category (and amount, if none typed yet).
    if (!choice || choice.type === "none") {
      if (p.last_transfer_account_id) {
        const a = accounts.find((x) => x.id === p.last_transfer_account_id);
        if (a) {
          setMode("transfer");
          setChoice({ type: "transfer", accountId: a.id, label: a.name });
        }
      } else if (p.last_category_id) {
        const c = categories.find((x) => x.id === p.last_category_id);
        if (c && c.type !== "transfer") {
          setMode(c.type);
          setChoice({ type: "category", id: c.id, label: c.path });
        }
      }
    }
    if (!amountText && p.last_amount) setAmountText(centsToInput(p.last_amount));
  }

  const amount = parseAmount(amountText);
  const account = accounts.find((a) => a.id === accountId);
  const signed = useMemo(() => {
    if (amount == null) return 0;
    if (mode === "income") return amount;
    if (mode === "transfer") return transferOut ? -amount : amount;
    return -amount;
  }, [amount, mode, transferOut]);

  const splitSum = lines ? lines.reduce((s, l) => s + (lineCents(l) ?? 0), 0) : 0;
  const errors = {
    amount: amount == null || (amount === 0 && !lockedSplits) ? t.invalidAmount : undefined,
    account: accountId == null ? t.required : undefined,
    transfer: mode === "transfer" && !lockedSplits && !lines && choice?.type !== "transfer" ? t.required : undefined,
    split: lines && (splitSum !== signed || lines.some((l) => lineCents(l) == null)) ? t.splitMustBalance : undefined,
  };
  const valid = !errors.amount && !errors.account && !errors.transfer && !errors.split;

  function startSplit() {
    const outflow = mode !== "income";
    const first = { ...newLine(outflow, signed || undefined), choice: choice?.type === "category" ? choice : null };
    if (mode === "transfer") setMode("expense");
    setLines([first, newLine(outflow)]);
  }

  function removeSplit() {
    const withChoice = lines?.find((l) => l.choice?.type === "category");
    setChoice(withChoice?.choice ?? null);
    setLines(null);
  }

  async function save() {
    setTouched(true);
    if (!valid || accountId == null) {
      if (errors.split) notify(t.error, errors.split);
      return;
    }
    const fromLines = lines?.map((l) => ({
      amount: lineCents(l)!,
      category_id: l.choice?.type === "category" ? l.choice.id : null,
      transfer_account_id: l.choice?.type === "transfer" ? l.choice.accountId : null,
      memo: l.memo.trim() || null,
    }));
    const splits: TransactionInput["splits"] = lockedSplits ?? fromLines ?? [
      {
        amount: signed,
        category_id: choice?.type === "category" ? choice.id : null,
        transfer_account_id: choice?.type === "transfer" ? choice.accountId : null,
        memo: null,
      },
    ];
    const body: TransactionInput = { account_id: accountId, date, payee: payee.trim() || null, memo: memo.trim() || null, status, splits };
    setSaving(true);
    try {
      if (purpose.kind === "schedule") {
        const sched = { account_id: accountId, payee: body.payee, memo: body.memo, frequency, next_date: date, end_date: endDate, active: true, splits };
        if (editingSchedule) await api(`/schedules/${editingSchedule.id}`, { method: "PUT", body: sched });
        else await api("/schedules", { method: "POST", body: sched });
      } else if (purpose.kind === "enter") {
        // Sent whole, so one-time changes apply; the client_id makes a retry safe (no double entry or advance).
        await api(`/schedules/${purpose.schedule.id}/enter`, { method: "POST", body: { ...body, client_id: Crypto.randomUUID() } });
      } else if (editingId) {
        await api(`/transactions/${editingId}`, { method: "PUT", body });
      } else {
        const withId = { ...body, client_id: Crypto.randomUUID() };
        try {
          await api("/transactions", { method: "POST", body: withId });
        } catch (e) {
          if (!(e instanceof NetworkError)) throw e;
          await enqueue(withId);
          await refreshQueue();
          notify(t.pending, t.offlineSaved);
        }
      }
      invalidate();
      router.back();
    } catch (e: any) {
      notify(t.error, e.message);
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    const path = editingSchedule ? `/schedules/${editingSchedule.id}` : `/transactions/${editingId}`;
    if (!(await confirm(t.deleteConfirm, "", t.delete))) return;
    try {
      await api(path, { method: "DELETE" });
      invalidate();
      router.back();
    } catch (e: any) {
      notify(t.error, e.message);
    }
  }

  const color = mode === "income" || (mode === "transfer" && !transferOut) ? theme.positive : mode === "expense" ? theme.negative : theme.text;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Stack.Screen
        options={{
          title:
            purpose.kind === "enter" ? t.enterSchedule : purpose.kind === "schedule" ? (editingSchedule ? t.editSchedule : t.newSchedule) : editingId ? t.editTransaction : t.newTransaction,
          headerLeft: () => (
            <Pressable onPress={() => router.back()} hitSlop={8} style={{ paddingHorizontal: Platform.OS === "web" ? 16 : 0 }}>
              <Text style={{ color: theme.brand, fontSize: 16 }}>{t.cancel}</Text>
            </Pressable>
          ),
          headerRight: () => (
            <Pressable onPress={save} disabled={saving} hitSlop={8} style={{ paddingHorizontal: Platform.OS === "web" ? 16 : 0 }}>
              <Text style={{ color: theme.brand, fontSize: 16, fontWeight: "700", opacity: saving ? 0.5 : 1 }}>{t.save}</Text>
            </Pressable>
          ),
        }}
      />
      <ScrollView
        contentContainerStyle={
          desktop
            ? { padding: 24, margin: 16, borderRadius: 14, backgroundColor: theme.card, borderWidth: 0.5, borderColor: theme.border }
            : { padding: 16 }
        }
        keyboardShouldPersistTaps="handled"
      >
        {purpose.kind === "enter" ? <Text style={{ color: theme.muted, fontSize: 13, marginBottom: 12 }}>{t.oneTimeHint}</Text> : null}
        {editingSchedule && !editingSchedule.active ? <Text style={{ color: theme.warning, fontSize: 13, marginBottom: 12 }}>{t.finishedHint}</Text> : null}
        {lockedSplits ? (
          <View style={{ padding: 12, borderRadius: 10, backgroundColor: theme.chip, marginBottom: 16 }}>
            <Text style={{ color: theme.text, fontWeight: "600", marginBottom: 6 }}>
              {t.split}: {formatCents(lockedSplits.reduce((s, x) => s + x.amount, 0))}
            </Text>
            {tx?.splits.map((s, i) => (
              <Text key={i} style={{ color: theme.muted, fontSize: 13 }}>
                {s.transfer_account_name ? `[${s.transfer_account_name}]` : s.category ?? t.uncategorized} · {formatCents(s.amount)}
              </Text>
            ))}
            <Text style={{ color: theme.muted, fontSize: 12, marginTop: 8 }}>{t.investmentReadOnly}</Text>
          </View>
        ) : (
          <>
            <Segmented
              value={mode}
              onChange={(m) => {
                // In a split, switching expense <-> income flips every line's direction with it.
                if (lines && m !== mode) setLines(lines.map((l) => ({ ...l, outflow: !l.outflow })));
                setMode(m);
                setChoice(null);
              }}
              options={[
                { value: "expense", label: t.expense },
                { value: "income", label: t.income },
                ...(lines ? [] : [{ value: "transfer" as Mode, label: t.transfer }]),
              ]}
            />
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", marginVertical: 18 }}>
              <Text style={{ fontSize: 44, fontWeight: "700", color }}>$</Text>
              <TextInput
                value={amountText}
                onChangeText={setAmountText}
                onBlur={() => setAmountText(tidyAmountText(amountText))}
                placeholder="0.00"
                placeholderTextColor={theme.muted}
                keyboardType="decimal-pad"
                autoFocus={isNew}
                accessibilityLabel={t.amount}
                style={{ fontSize: 44, fontWeight: "700", color, minWidth: 120, fontVariant: ["tabular-nums"] }}
              />
            </View>
            {touched && errors.amount ? <Text style={{ color: theme.negative, textAlign: "center", marginTop: -12, marginBottom: 12 }}>{errors.amount}</Text> : null}
          </>
        )}

        <View style={{ zIndex: 10 }}>
          <Field
            label={t.payee}
            value={payee}
            onChangeText={setPayee}
            onFocus={() => setPayeeFocused(true)}
            onBlur={() => setTimeout(() => setPayeeFocused(false), 150)}
            autoCorrect={false}
            returnKeyType="done"
          />
          {suggestions.length ? (
            <View style={{ marginTop: -10, marginBottom: 14, borderRadius: 10, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.card, overflow: "hidden" }}>
              {suggestions.map((p) => (
                <Pressable key={p.id} onPress={() => pickPayee(p)} style={({ pressed }) => ({ padding: 12, backgroundColor: pressed ? theme.chip : "transparent" })}>
                  <Text style={{ color: theme.text }}>{p.name}</Text>
                  {p.last_category ? <Text style={{ color: theme.muted, fontSize: 12 }}>{p.last_category}</Text> : null}
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>

        {lockedSplits ? null : lines ? (
          <View>
            <SplitEditor
              lines={lines}
              onChange={setLines}
              totalCents={signed}
              outflowDefault={mode !== "income"}
              categories={categories}
              accounts={accounts}
              accountId={accountId}
            />
            <Pressable onPress={removeSplit} style={{ marginTop: -4, marginBottom: 14 }}>
              <Text style={{ color: theme.brand }}>{t.unsplitAction}</Text>
            </Pressable>
          </View>
        ) : mode === "transfer" ? (
          <View>
            <PickerRow label={transferOut ? t.toAccount : t.fromAccount} value={choice?.label} placeholder={t.pickAccount} onPress={() => setPicker("category")} />
            <Pressable onPress={() => setTransferOut((v) => !v)} style={{ marginTop: -8, marginBottom: 14 }}>
              <Text style={{ color: theme.brand }}>⇄ {transferOut ? t.fromAccount : t.toAccount}</Text>
            </Pressable>
            {touched && errors.transfer ? <Text style={{ color: theme.negative, marginTop: -8, marginBottom: 12 }}>{errors.transfer}</Text> : null}
          </View>
        ) : (
          <View>
            <PickerRow label={t.category} value={choice?.label} placeholder={t.uncategorized} onPress={() => setPicker("category")} />
            <Pressable onPress={startSplit} style={{ marginTop: -8, marginBottom: 14 }}>
              <Text style={{ color: theme.brand }}>⑂ {t.splitAction}</Text>
            </Pressable>
          </View>
        )}

        <PickerRow label={t.account} value={account?.name} placeholder={t.pickAccount} onPress={() => setPicker("account")} disabled={!!lockedSplits} />
        {purpose.kind === "schedule" ? <PickerRow label={t.frequency} value={frequencyLabel(frequency)} onPress={() => setPicker("frequency")} /> : null}
        <DateField label={purpose.kind === "schedule" ? t.nextDate : t.date} value={date} onChange={setDate} />
        {purpose.kind === "schedule" ? (
          endDate ? (
            <View>
              <DateField label={t.endDate} value={endDate} onChange={setEndDate} />
              <Pressable onPress={() => setEndDate(null)} style={{ marginTop: -8, marginBottom: 14 }}>
                <Text style={{ color: theme.brand }}>{t.clearEndDate}</Text>
              </Pressable>
            </View>
          ) : (
            <View style={{ marginBottom: 14 }}>
              <Text style={{ color: theme.muted, fontSize: 13, marginBottom: 4 }}>{t.endDate}</Text>
              <Pressable onPress={() => setEndDate(date)}>
                <Text style={{ color: theme.text, fontSize: 16 }}>
                  {t.noEnd} · <Text style={{ color: theme.brand }}>{t.pickEndDate}</Text>
                </Text>
              </Pressable>
            </View>
          )
        ) : null}
        <Field label={t.memo} value={memo} onChangeText={setMemo} />

        {purpose.kind === "schedule" ? null : (
          <>
            <Text style={{ color: theme.muted, fontSize: 13, marginBottom: 4 }}>{t.status}</Text>
            <Segmented
              value={status}
              onChange={setStatus}
              options={[
                { value: "uncleared", label: t.status_uncleared },
                { value: "cleared", label: t.status_cleared },
                { value: "reconciled", label: t.status_reconciled },
              ]}
            />
          </>
        )}

        <Button title={purpose.kind === "enter" ? t.enter : t.save} onPress={save} loading={saving} style={{ marginTop: 24 }} />
        {editingId || editingSchedule ? <Button title={t.delete} kind="danger" onPress={confirmDelete} style={{ marginTop: 8 }} /> : null}
      </ScrollView>

      <CategoryPicker
        visible={picker === "category"}
        onClose={() => setPicker(null)}
        onPick={(c) => {
          setChoice(c.type === "none" ? null : c);
          setPicker(null);
        }}
        categories={categories}
        accounts={accounts}
        excludeAccountId={accountId ?? undefined}
        kind={mode}
      />
      <OptionPicker
        visible={picker === "frequency"}
        title={t.frequency}
        options={FREQUENCIES.map((f) => ({ key: f.value, label: f.label }))}
        onClose={() => setPicker(null)}
        onPick={(o) => {
          setFrequency(o.key as Frequency);
          setPicker(null);
        }}
      />
      <AccountPicker
        visible={picker === "account"}
        onClose={() => setPicker(null)}
        onPick={(a) => {
          setAccountId(a.id);
          setPicker(null);
        }}
        accounts={accounts}
      />
    </KeyboardAvoidingView>
  );
}
