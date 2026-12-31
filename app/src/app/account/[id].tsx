import { router, Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, Text, TextInput, View } from "react-native";
import { BalanceChart, useBalances } from "../../components/charts";
import { RegisterEditRow } from "../../components/RegisterEditRow";
import { RegisterHeader, RegisterTableRow } from "../../components/RegisterTable";
import { FabButton, STATUS_MARK } from "../../components/shared";
import { SortBar, type TransactionSort } from "../../components/SortBar";
import { Button, ErrorBox, Money } from "../../components/ui";
import { useDesktop } from "../../lib/desktop";
import { useApp, useFetch } from "../../lib/app-context";
import { qs } from "../../lib/api";
import { t } from "../../lib/i18n";
import type { Account, Category, RegisterRow, Status, Transaction } from "../../lib/types";
import { useTheme } from "../../lib/theme";

const NEXT_STATUS: Record<Status, Status> = { uncleared: "cleared", cleared: "uncleared", reconciled: "reconciled" };

export default function Register() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const accountId = Number(id);
  const theme = useTheme();
  const desktop = useDesktop();
  const { api, dataVersion, invalidate, queue } = useApp();
  const { data: accountsData } = useFetch<{ accounts: Account[] }>("/accounts");
  const account = accountsData?.accounts.find((a) => a.id === accountId);
  const { data: categoriesData } = useFetch<{ categories: Category[] }>(desktop ? "/categories" : null);
  // Desktop edits in place, like Quicken: the row being edited (with its splits), or the blank "new" row.
  const [editing, setEditing] = useState<{ tx: Transaction } | { tx: null; n: number } | null>(null);

  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [sort, setSort] = useState<TransactionSort>("date_desc");
  // First page is keyed by what it depends on; "loading" is simply "the loaded key is stale".
  const pageKey = `${accountId}|${debounced}|${sort}|${dataVersion}`;
  const [page, setPage] = useState<{ key: string; rows: RegisterRow[]; cursor: string | null; error: Error | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const requestId = useRef(0);

  useEffect(() => {
    const h = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(h);
  }, [query]);

  const fetchPage = useCallback(
    (cursor?: string | null) =>
      api<{ items: RegisterRow[]; next_cursor: string | null }>(
        `/transactions${qs({ account_id: accountId, q: debounced, sort, limit: 100, cursor: cursor ?? undefined })}`,
      ),
    [api, accountId, debounced, sort],
  );

  useEffect(() => {
    const rid = ++requestId.current;
    fetchPage()
      .then((res) => {
        if (rid === requestId.current) setPage({ key: pageKey, rows: res.items, cursor: res.next_cursor, error: null });
      })
      .catch((e) => {
        if (rid === requestId.current) setPage((p) => ({ key: pageKey, rows: p?.rows ?? [], cursor: null, error: e }));
      });
  }, [fetchPage, pageKey, refreshNonce]);

  const loading = page?.key !== pageKey;
  const rows = page?.rows ?? [];
  const cursor = page?.key === pageKey ? page.cursor : null;
  const error = page?.error ?? null;
  const setRows = (f: (r: RegisterRow[]) => RegisterRow[]) => setPage((p) => (p ? { ...p, rows: f(p.rows) } : p));
  const reload = () => setRefreshNonce((n) => n + 1);

  async function loadMore() {
    if (!cursor || loadingMore || loading) return;
    const rid = requestId.current;
    setLoadingMore(true);
    try {
      const res = await fetchPage(cursor);
      if (rid === requestId.current) setPage((p) => (p ? { ...p, rows: [...p.rows, ...res.items], cursor: res.next_cursor } : p));
    } catch {
      // keep what we have; the user can scroll again
    } finally {
      setLoadingMore(false);
    }
  }

  const pending = useMemo(() => queue.filter((q) => q.input.account_id === accountId), [queue, accountId]);

  async function toggleCleared(row: RegisterRow) {
    const next = NEXT_STATUS[row.status];
    if (next === row.status) return;
    setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, status: next } : r)));
    try {
      await api(`/transactions/${row.id}/status`, { method: "PATCH", body: { status: next } });
    } catch {
      invalidate();
    }
  }

  const openTx = (row: RegisterRow) => router.push({ pathname: "/transaction/edit", params: { id: String(row.id) } });
  async function editInline(row: RegisterRow) {
    if (row.is_investment) return openTx(row);
    try {
      setEditing({ tx: await api<Transaction>(`/transactions/${row.id}`) });
    } catch {
      openTx(row);
    }
  }
  const editNew = () => setEditing((e) => ({ tx: null, n: (e && !e.tx ? e.n : 0) + 1 }));
  const inlineEditor = (tx: Transaction | null, key: string) => (
    <RegisterEditRow
      key={key}
      accountId={accountId}
      tx={tx}
      categories={categoriesData?.categories ?? []}
      accounts={accountsData?.accounts ?? []}
      // After adding one, the blank row is ready for the next, as in Quicken.
      onDone={(saved) => (saved && !tx ? editNew() : setEditing(null))}
      onMore={() => {
        setEditing(null);
        if (tx) router.push({ pathname: "/transaction/edit", params: { id: String(tx.id) } });
        else newTx();
      }}
    />
  );
  const reconcile = () => router.push({ pathname: "/account/reconcile", params: { id: String(accountId), name: account?.name ?? name ?? "" } });
  const newTx = () => router.push({ pathname: "/transaction/edit", params: { account_id: String(accountId) } });
  const showBalance = sort.startsWith("date");
  const [chart, setChart] = useState(desktop);
  const history = useBalances(chart ? accountId : null);
  const chartPanel = chart ? (
    <View style={{ marginHorizontal: desktop ? 16 : 0, marginBottom: 10, padding: 12, borderRadius: 12, backgroundColor: theme.card, borderWidth: 0.5, borderColor: theme.border }}>
      <Text style={{ color: theme.muted, fontSize: 12 }}>{t.balanceTrend}</Text>
      <BalanceChart data={history.data?.accounts.length === 1 ? history.data : undefined} />
    </View>
  ) : null;

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          title: account?.name ?? name ?? "",
          headerRight: desktop
            ? undefined
            : () => (
                <Pressable onPress={reconcile} hitSlop={10} accessibilityRole="button">
                  <Text style={{ color: theme.brand, fontSize: 16, fontWeight: "600" }}>{t.reconcile}</Text>
                </Pressable>
              ),
        }}
      />
      {desktop ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 16, paddingHorizontal: 16, paddingBottom: 10 }}>
          {account ? (
            <View>
              <Text style={{ color: theme.muted, fontSize: 12 }}>{t.colBalance}</Text>
              <Money cents={account.balance} colored={false} style={{ fontSize: 24, fontWeight: "800", color: theme.text }} />
            </View>
          ) : null}
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t.search}
            placeholderTextColor={theme.muted}
            autoCorrect={false}
            style={{ flex: 1, maxWidth: 360, height: 36, borderRadius: 8, paddingHorizontal: 12, backgroundColor: theme.chip, color: theme.text, fontSize: 14 }}
          />
          <View style={{ flex: 1 }} />
          <Button title={chart ? t.hideChart : t.showChart} kind="secondary" onPress={() => setChart((c) => !c)} style={{ paddingHorizontal: 18, height: 38 }} />
          <Button title={t.reconcile} kind="secondary" onPress={reconcile} style={{ paddingHorizontal: 18, height: 38 }} />
          <Button title={`+ ${t.newTransaction}`} onPress={editNew} style={{ paddingHorizontal: 18, height: 38 }} />
        </View>
      ) : null}
      {desktop ? chartPanel : null}
      {desktop ? <RegisterHeader sort={sort} onSort={setSort} showBalance={showBalance} /> : null}
      <View style={{ paddingHorizontal: 16, paddingBottom: 8, display: desktop ? "none" : "flex" }}>
        {account ? (
          <>
            <Money cents={account.balance} colored={false} style={{ fontSize: 30, fontWeight: "800", color: theme.text }} />
            {account.holdings_value ? (
              <Text style={{ color: theme.muted, fontSize: 12 }}>
                <Money cents={account.cash_balance} colored={false} style={{ fontSize: 12, color: theme.muted }} /> +{" "}
                <Money cents={account.holdings_value} colored={false} style={{ fontSize: 12, color: theme.muted }} />
              </Text>
            ) : null}
          </>
        ) : null}
        {account ? (
          <Pressable onPress={() => setChart((c) => !c)} hitSlop={6} style={{ marginTop: 4 }}>
            <Text style={{ color: theme.brand, fontSize: 13 }}>{chart ? t.hideChart : t.showChart}</Text>
          </Pressable>
        ) : null}
        {desktop ? null : chartPanel}
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t.search}
          placeholderTextColor={theme.muted}
          clearButtonMode="while-editing"
          autoCorrect={false}
          style={{ marginTop: 10, height: 40, borderRadius: 10, paddingHorizontal: 12, backgroundColor: theme.chip, color: theme.text, fontSize: 16 }}
        />
        <SortBar value={sort} onChange={setSort} />
      </View>
      {error && !rows.length ? <ErrorBox error={error} onRetry={reload} /> : null}
      <FlatList
        data={rows}
        keyExtractor={(r) => String(r.id)}
        refreshControl={<RefreshControl refreshing={loading && rows.length > 0 && refreshNonce > 0} onRefresh={reload} tintColor={theme.brand} />}
        onEndReachedThreshold={0.5}
        onEndReached={loadMore}
        extraData={editing}
        ListHeaderComponent={
          desktop ? (
            editing && !editing.tx ? (
              inlineEditor(null, `new-${editing.n}`)
            ) : (
              <Pressable
                onPress={editNew}
                accessibilityRole="button"
                style={({ hovered }: { hovered?: boolean }) => ({
                  minHeight: 32,
                  justifyContent: "center",
                  paddingLeft: 38,
                  backgroundColor: hovered ? theme.chip : theme.card,
                  borderBottomWidth: 0.5,
                  borderBottomColor: theme.border,
                })}
              >
                <Text style={{ color: theme.muted, fontSize: 13 }}>+ {t.newTransactionRow}</Text>
              </Pressable>
            )
          ) : pending.length ? (
            <View>
              {pending.map((p) => (
                <View key={p.client_id} style={{ flexDirection: "row", paddingHorizontal: 16, paddingVertical: 12, backgroundColor: theme.chip }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text }}>{p.input.payee || "—"}</Text>
                    <Text style={{ color: p.error ? theme.negative : theme.warning, fontSize: 12 }}>
                      {p.input.date} · {p.error ? t.syncFailed : t.pending}
                    </Text>
                  </View>
                  <Money cents={p.input.splits.reduce((s, x) => s + x.amount, 0)} />
                </View>
              ))}
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          loading ? <ActivityIndicator style={{ margin: 32 }} color={theme.brand} /> : <Text style={{ color: theme.muted, textAlign: "center", margin: 32 }}>{t.noTransactions}</Text>
        }
        ListFooterComponent={loadingMore ? <ActivityIndicator style={{ margin: 16 }} color={theme.brand} /> : <View style={{ height: 100 }} />}
        renderItem={({ item, index }) =>
          desktop ? (
            editing?.tx?.id === item.id ? (
              inlineEditor(editing.tx, `edit-${item.id}`)
            ) : (
              <RegisterTableRow row={item} index={index} showBalance={showBalance} onOpen={() => editInline(item)} onToggleStatus={() => toggleCleared(item)} />
            )
          ) : (
          <Pressable
            onPress={() => openTx(item)}
            onLongPress={() => toggleCleared(item)}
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
              <Text style={{ color: theme.text, fontSize: 16 }} numberOfLines={1}>
                {item.payee || item.memo || "—"}
              </Text>
              <Text style={{ color: theme.muted, fontSize: 12, marginTop: 2 }} numberOfLines={1}>
                {item.date} · {item.category_label ?? t.uncategorized}
              </Text>
            </View>
            <View style={{ alignItems: "flex-end" }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                {STATUS_MARK[item.status] ? (
                  <Text style={{ color: theme.muted, fontSize: 11, fontWeight: "700" }}>{STATUS_MARK[item.status]}</Text>
                ) : null}
                <Money cents={item.amount} style={{ fontSize: 16, fontWeight: "600" }} />
              </View>
              {item.running_balance != null && sort.startsWith("date") ? (
                <Money cents={item.running_balance} colored={false} style={{ fontSize: 12, color: theme.muted, marginTop: 2 }} />
              ) : null}
            </View>
          </Pressable>
          )
        }
      />
      {desktop ? null : <FabButton onPress={newTx} />}
    </View>
  );
}
