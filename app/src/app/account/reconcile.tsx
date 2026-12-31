import { router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, ScrollView, Text, View } from "react-native";
import { toIso, DateField } from "../../components/DateField";
import { pickStatementPdf, StatementReview, type ParsedStatement } from "../../components/StatementReview";
import { Button, Card, ErrorBox, Field, Money, Segmented } from "../../components/ui";
import { useApp, useFetch } from "../../lib/app-context";
import { confirm, notify } from "../../lib/confirm";
import { useDesktop } from "../../lib/desktop";
import { t } from "../../lib/i18n";
import { formatCents, parseAmount } from "../../lib/money";
import { useTheme } from "../../lib/theme";
import type { Account } from "../../lib/types";

interface Item {
  id: number;
  date: string;
  amount: number;
  status: "uncleared" | "cleared";
  check_number: string | null;
  memo: string | null;
  payee: string | null;
}
interface State {
  last: { statement_date: string; ending_balance: number } | null;
  reconciled_balance: number;
  cleared_balance: number;
  items: Item[];
}
interface Statement {
  date: string;
  balance: number;
}

/** Credit cards and loans are kept negative; their statements show what is owed as a positive number. */
const owes = (a?: Account) => a?.kind === "credit" || a?.kind === "liability";

export default function Reconcile() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const accountId = Number(id);
  const { data: accountsData } = useFetch<{ accounts: Account[] }>("/accounts");
  const account = accountsData?.accounts.find((a) => a.id === accountId);
  const [statement, setStatement] = useState<Statement | null>(null);
  const [draft, setDraft] = useState<{ date: string; balance: number | null } | null>(null);
  const [review, setReview] = useState<ParsedStatement | null>(null);
  const title = `${t.reconcile}: ${account?.name ?? name ?? ""}`;
  const flip = owes(account);
  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title }} />
      {statement ? (
        <Match
          accountId={accountId}
          statement={statement}
          onChangeStatement={() => {
            setDraft(statement);
            setStatement(null);
          }}
        />
      ) : review ? (
        <StatementReview
          accountId={accountId}
          flip={flip}
          parsed={review}
          onCancel={() => setReview(null)}
          onApplied={() => {
            setReview(null);
            if (review.ending_balance != null) setStatement({ date: review.statement_date, balance: review.ending_balance });
            else setDraft({ date: review.statement_date, balance: null });
          }}
        />
      ) : (
        <Setup key={JSON.stringify(draft)} accountId={accountId} account={account} initial={draft} onStart={setStatement} onImported={setReview} />
      )}
    </View>
  );
}

function Setup({
  accountId,
  account,
  initial,
  onStart,
  onImported,
}: {
  accountId: number;
  account?: Account;
  initial: { date: string; balance: number | null } | null;
  onStart: (s: Statement) => void;
  onImported: (p: ParsedStatement) => void;
}) {
  const theme = useTheme();
  const { api } = useApp();
  const { data, error, reload } = useFetch<State>(`/accounts/${accountId}/reconcile`);
  const flip = owes(account);
  const [date, setDate] = useState(() => initial?.date ?? toIso(new Date()));
  const [text, setText] = useState(() => (initial?.balance != null ? formatCents(flip ? -initial.balance : initial.balance).replace("−", "-") : ""));
  const [touched, setTouched] = useState(false);
  const [importing, setImporting] = useState(false);

  async function importPdf() {
    setImporting(true);
    try {
      const file = await pickStatementPdf();
      if (!file) return;
      onImported(await api<ParsedStatement>(`/accounts/${accountId}/statement`, { method: "POST", raw: { data: file, type: "application/pdf" }, timeoutMs: 60_000 }));
    } catch (e) {
      notify(t.statementFailed, (e as Error).message);
    } finally {
      setImporting(false);
    }
  }
  const cents = parseAmount(text);
  const negative = text.trim().startsWith("-") || text.trim().startsWith("−");
  const balance = cents == null ? null : (flip ? -cents : cents) * (negative ? -1 : 1);

  if (error && !data) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <ActivityIndicator style={{ margin: 32 }} color={theme.brand} />;
  const shown = (c: number) => (flip ? -c : c);
  return (
    <ScrollView contentContainerStyle={{ padding: 16, maxWidth: 520, width: "100%", alignSelf: "center" }} keyboardShouldPersistTaps="handled">
      <Card style={{ marginBottom: 16 }}>
        <Text style={{ color: theme.muted, fontSize: 13 }}>{t.reconcileOpening}</Text>
        <Money cents={shown(data.reconciled_balance)} colored={false} style={{ fontSize: 26, fontWeight: "800", color: theme.text, marginTop: 2 }} />
        <Text style={{ color: theme.muted, fontSize: 12, marginTop: 6 }}>
          {data.last ? t.reconcileLast(data.last.statement_date, formatCents(shown(data.last.ending_balance))) : t.reconcileNever}
        </Text>
      </Card>
      <Button title={t.statementImport} kind="secondary" loading={importing} onPress={importPdf} style={{ marginBottom: 6 }} />
      <Text style={{ color: theme.muted, fontSize: 12, marginBottom: 18, textAlign: "center" }}>{t.statementImportHint}</Text>
      <DateField label={t.reconcileStatementDate} value={date} onChange={setDate} />
      <Field
        label={flip ? t.reconcileEndingOwed : t.reconcileEndingBalance}
        value={text}
        onChangeText={setText}
        onBlur={() => setTouched(true)}
        keyboardType="numbers-and-punctuation"
        placeholder="$0.00"
        error={touched && balance == null ? t.invalidAmount : undefined}
      />
      <Text style={{ color: theme.muted, fontSize: 12, marginTop: -8, marginBottom: 16 }}>{t.reconcileNegativeHint}</Text>
      <Button title={t.reconcileStart} disabled={balance == null} onPress={() => balance != null && onStart({ date, balance })} />
    </ScrollView>
  );
}

function Match({ accountId, statement, onChangeStatement }: { accountId: number; statement: Statement; onChangeStatement: () => void }) {
  const theme = useTheme();
  const desktop = useDesktop();
  const { api, invalidate } = useApp();
  const { data: accountsData } = useFetch<{ accounts: Account[] }>("/accounts");
  const flip = owes(accountsData?.accounts.find((a) => a.id === accountId));
  const { data, error, reload } = useFetch<State>(`/accounts/${accountId}/reconcile?through=${statement.date}`);
  // Local marks win until the next fetch, which already reflects them.
  const [markState, setMarkState] = useState<{ src?: State; m: Record<number, boolean> }>({ m: {} });
  const marks = markState.src === data ? markState.m : {};
  const setMarks = (m: Record<number, boolean>) => setMarkState({ src: data, m });
  const [side, setSide] = useState<"out" | "in">("out");
  const [finishing, setFinishing] = useState(false);

  const items = useMemo(() => data?.items ?? [], [data]);
  const isMarked = (i: Item) => marks[i.id] ?? i.status === "cleared";
  const cleared = (data?.reconciled_balance ?? 0) + items.reduce((s, i) => s + (isMarked(i) ? i.amount : 0), 0);
  const difference = statement.balance - cleared;
  const out = useMemo(() => items.filter((i) => i.amount < 0), [items]);
  const inc = useMemo(() => items.filter((i) => i.amount >= 0), [items]);
  const shown = (c: number) => (flip ? -c : c);

  async function mark(list: Item[], on: boolean) {
    const ids = list.filter((i) => isMarked(i) !== on).map((i) => i.id);
    if (!ids.length) return;
    const before = marks;
    setMarks({ ...marks, ...Object.fromEntries(ids.map((x) => [x, on])) });
    try {
      await api(`/accounts/${accountId}/status`, { method: "POST", body: { ids, status: on ? "cleared" : "uncleared" } });
    } catch (e) {
      setMarks(before);
      notify(t.reconcileFailed, (e as Error).message);
    }
  }

  async function finish() {
    const adjust = difference !== 0;
    if (adjust && !(await confirm(t.reconcileAdjust(formatCents(shown(difference))), t.reconcileAdjustMsg(formatCents(shown(difference))), t.reconcileFinish, false))) return;
    setFinishing(true);
    try {
      const r = await api<{ reconciled_count: number }>(`/accounts/${accountId}/reconcile`, {
        method: "POST",
        body: { statement_date: statement.date, ending_balance: statement.balance, adjust },
      });
      invalidate();
      notify(t.reconcileDone, t.reconcileDoneMsg(r.reconciled_count));
      router.back();
    } catch (e) {
      notify(t.reconcileFailed, (e as Error).message);
    } finally {
      setFinishing(false);
    }
  }

  if (error && !data) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <ActivityIndicator style={{ margin: 32 }} color={theme.brand} />;

  const column = (label: string, list: Item[]) => {
    const all = list.length > 0 && list.every(isMarked);
    const total = list.reduce((s, i) => s + (isMarked(i) ? i.amount : 0), 0);
    return (
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingVertical: 8, gap: 8 }}>
          <Text style={{ color: theme.text, fontWeight: "700", fontSize: 15, flex: 1 }}>
            {label} <Text style={{ color: theme.muted, fontWeight: "400" }}>({list.filter(isMarked).length}/{list.length})</Text>
          </Text>
          <Money cents={Math.abs(total)} colored={false} style={{ color: theme.muted, fontSize: 13 }} />
          <Pressable accessibilityRole="button" onPress={() => mark(list, !all)} disabled={!list.length} hitSlop={8}>
            <Text style={{ color: theme.brand, fontWeight: "600", fontSize: 13 }}>{all ? t.reconcileUnmarkAll : t.reconcileMarkAll}</Text>
          </Pressable>
        </View>
        <FlatList
          data={list}
          keyExtractor={(i) => String(i.id)}
          initialNumToRender={40}
          ListEmptyComponent={<Text style={{ color: theme.muted, textAlign: "center", margin: 24 }}>{t.reconcileEmpty}</Text>}
          renderItem={({ item, index }) => (
            <ItemRow item={item} marked={isMarked(item)} zebra={index % 2 === 1} onToggle={() => mark([item], !isMarked(item))} />
          )}
        />
      </View>
    );
  };

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, padding: 12, borderBottomWidth: 0.5, borderBottomColor: theme.border, backgroundColor: theme.card }}>
        <Summary label={`${t.reconcileStatement} · ${statement.date}`} cents={shown(statement.balance)} />
        <Summary label={t.reconcileCleared} cents={shown(cleared)} />
        <Summary
          label={t.reconcileDifference}
          cents={shown(difference)}
          color={difference === 0 ? theme.positive : theme.negative}
          testID="reconcile-difference"
        />
      </View>
      <Text style={{ color: theme.muted, fontSize: 12, paddingHorizontal: 12, paddingTop: 8 }}>
        {t.reconcileHint}
        {desktop ? null : (
          <Text style={{ color: theme.brand, fontWeight: "600" }} onPress={onChangeStatement}>
            {"  "}
            {t.reconcileChangeStatement}
          </Text>
        )}
      </Text>
      {desktop ? (
        <View style={{ flex: 1, flexDirection: "row", gap: 12, padding: 8 }}>
          {column(t.reconcilePayments, out)}
          <View style={{ width: 0.5, backgroundColor: theme.border }} />
          {column(t.reconcileDeposits, inc)}
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
            <Segmented
              value={side}
              onChange={setSide}
              options={[
                { value: "out", label: `${t.reconcilePayments} (${out.length})` },
                { value: "in", label: `${t.reconcileDeposits} (${inc.length})` },
              ]}
            />
          </View>
          {side === "out" ? column(t.reconcilePayments, out) : column(t.reconcileDeposits, inc)}
        </View>
      )}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, padding: 12, borderTopWidth: 0.5, borderTopColor: theme.border, backgroundColor: theme.card }}>
        {desktop ? (
          <>
            <Button title={t.reconcileChangeStatement} kind="secondary" onPress={onChangeStatement} style={{ paddingHorizontal: 16 }} />
            <Button title={t.reconcileLater} kind="secondary" onPress={() => router.back()} style={{ paddingHorizontal: 16 }} />
            <View style={{ flex: 1 }} />
          </>
        ) : null}
        <Button
          title={difference === 0 ? t.reconcileFinish : t.reconcileAdjust(formatCents(shown(difference)))}
          kind={difference === 0 ? "primary" : "secondary"}
          loading={finishing}
          onPress={finish}
          style={{ paddingHorizontal: 20, flexGrow: desktop ? 0 : 1 }}
        />
      </View>
    </View>
  );
}

function Summary({ label, cents, color, testID }: { label: string; cents: number; color?: string; testID?: string }) {
  const theme = useTheme();
  return (
    <View style={{ flexGrow: 1, flexBasis: 100 }} testID={testID}>
      <Text style={{ color: theme.muted, fontSize: 12 }}>{label}</Text>
      <Money cents={cents} colored={false} style={{ fontSize: 18, fontWeight: "800", color: color ?? theme.text }} />
    </View>
  );
}

function ItemRow({ item, marked, zebra, onToggle }: { item: Item; marked: boolean; zebra: boolean; onToggle: () => void }) {
  const theme = useTheme();
  const open = () => router.push({ pathname: "/transaction/edit", params: { id: String(item.id) } });
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: marked }}
      accessibilityLabel={`${item.date} ${item.payee ?? ""} ${formatCents(item.amount)}`}
      onPress={onToggle}
      onLongPress={open}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 9,
        backgroundColor: pressed ? theme.chip : zebra ? theme.chip + "66" : "transparent",
      })}
    >
      <View
        style={{
          width: 20,
          height: 20,
          borderRadius: 5,
          borderWidth: 1.5,
          borderColor: marked ? theme.brand : theme.muted,
          backgroundColor: marked ? theme.brand : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {marked ? <Text style={{ color: theme.brandText, fontSize: 13, fontWeight: "800", lineHeight: 15 }}>✓</Text> : null}
      </View>
      <Text style={{ color: theme.muted, fontSize: 13, width: 84, fontVariant: ["tabular-nums"] }}>{item.date}</Text>
      <Text style={{ color: theme.text, fontSize: 14, flex: 1 }} numberOfLines={1}>
        {item.check_number ? `#${item.check_number} ` : ""}
        {item.payee || item.memo || "—"}
      </Text>
      <Money cents={Math.abs(item.amount)} colored={false} style={{ color: theme.text, fontSize: 14, fontWeight: "600" }} />
      <Pressable accessibilityRole="button" accessibilityLabel={t.editTransaction} onPress={open} hitSlop={8}>
        <Text style={{ color: theme.muted, fontSize: 14 }}>✎</Text>
      </Pressable>
    </Pressable>
  );
}
