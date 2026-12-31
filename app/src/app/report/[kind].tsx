import { router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { GroupedBars, HBarList, LineChart } from "../../components/charts";
import { Card, ErrorBox, Loading, Money } from "../../components/ui";
import { useApp, useFetch } from "../../lib/app-context";
import { qs } from "../../lib/api";
import { t } from "../../lib/i18n";
import { formatCents, formatCompact } from "../../lib/money";
import { monthAxis, monthLabel, PERIODS, previousRange, rangeFor, type Period } from "../../lib/periods";
import type { CashflowReport, NetWorthReport, SpendingReport } from "../../lib/types";
import { useDesktop } from "../../lib/desktop";
import { useTheme } from "../../lib/theme";
import { REPORTS, type ReportKind } from "../../lib/reports";

interface PayeeReport {
  total: number;
  items: { payee_id: number | null; payee: string; total: number; transaction_count: number }[];
}

export default function ReportScreen() {
  const { kind } = useLocalSearchParams<{ kind: ReportKind }>();
  const meta = REPORTS.find((r) => r.kind === kind) ?? REPORTS[0];
  const theme = useTheme();
  const { invalidate } = useApp();
  const [period, setPeriod] = useState<Period>(kind === "networth" ? "12m" : "month");
  const range = useMemo(() => rangeFor(period), [period]);
  const desktop = useDesktop();

  return (
    <ScrollView
      contentContainerStyle={desktop ? { padding: 20, paddingBottom: 40, width: "100%", maxWidth: 1280, alignSelf: "center" } : { padding: 12, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={false} onRefresh={invalidate} tintColor={theme.brand} />}>
      <Stack.Screen options={{ title: meta.title }} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 12 }}>
        {PERIODS.map((p) => {
          const active = p.value === period;
          return (
            <Pressable
              key={p.value}
              onPress={() => setPeriod(p.value)}
              accessibilityState={{ selected: active }}
              style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: active ? theme.brand : theme.chip }}
            >
              <Text style={{ color: active ? theme.brandText : theme.text, fontWeight: active ? "600" : "400" }}>{p.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <Text style={{ color: theme.muted, fontSize: 12, marginBottom: 8 }}>
        {range.from} → {range.to}
      </Text>
      {kind === "spending" || kind === "income" ? <CategoryReport type={kind === "income" ? "income" : "expense"} range={range} /> : null}
      {kind === "payees" ? <PayeeReportView range={range} /> : null}
      {kind === "cashflow" ? <CashflowView range={range} /> : null}
      {kind === "networth" ? <NetWorthView range={range} /> : null}
      {kind === "compare" ? <CompareView range={range} /> : null}
    </ScrollView>
  );
}

type Range = { from: string; to: string };

function openTransactions(title: string, params: Record<string, string>) {
  router.push({ pathname: "/report/transactions", params: { title, ...params } });
}

function CategoryReport({ type, range }: { type: "expense" | "income"; range: Range }) {
  const theme = useTheme();
  const desktop = useDesktop();
  const [detail, setDetail] = useState(false);
  const r = useFetch<SpendingReport>(`/reports/spending${qs({ ...range, type, level: detail ? "leaf" : "top" })}`);
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  if (!r.data) return <Loading />;
  return (
    <Card>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8 }}>
        <Pressable onPress={() => setDetail((d) => !d)} hitSlop={8}>
          <Text style={{ color: theme.brand }}>
            {detail ? "☑" : "☐"} {t.detail}
          </Text>
        </Pressable>
        <Money cents={r.data.total} colored={false} style={{ color: theme.text, fontWeight: "700", fontSize: 18 }} />
      </View>
      {r.data.items.length ? (
        <HBarList
          wide={desktop}
          items={r.data.items.map((i) => ({ key: String(i.category_id), label: i.category, value: i.total }))}
          onPress={(key) => {
            const item = r.data!.items.find((i) => String(i.category_id) === key)!;
            openTransactions(item.category, { category_id: key, ...range });
          }}
        />
      ) : (
        <Text style={{ color: theme.muted }}>{t.noTransactions}</Text>
      )}
    </Card>
  );
}

function PayeeReportView({ range }: { range: Range }) {
  const theme = useTheme();
  const desktop = useDesktop();
  const r = useFetch<PayeeReport>(`/reports/payees${qs({ ...range, type: "expense", limit: 30 })}`);
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  if (!r.data) return <Loading />;
  return (
    <Card>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", marginBottom: 8 }}>
        <Money cents={r.data.total} colored={false} style={{ color: theme.text, fontWeight: "700", fontSize: 18 }} />
      </View>
      {r.data.items.length ? (
        <HBarList
          wide={desktop}
          items={r.data.items.map((i) => ({ key: String(i.payee_id ?? 0), label: i.payee || t.noPayee, value: i.total }))}
          onPress={(key) => {
            if (key === "0") return;
            const item = r.data!.items.find((i) => String(i.payee_id) === key)!;
            openTransactions(item.payee, { payee_id: key, ...range });
          }}
        />
      ) : (
        <Text style={{ color: theme.muted }}>{t.noTransactions}</Text>
      )}
    </Card>
  );
}

function CashflowView({ range }: { range: Range }) {
  const theme = useTheme();
  const desktop = useDesktop();
  const r = useFetch<CashflowReport>(`/reports/cashflow${qs(range)}`);
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  if (!r.data) return <Loading />;
  const chart = (
    <GroupedBars
      months={r.data.months.map((m) => ({ key: m.month, label: monthLabel(m.month), axisLabel: monthAxis(m.month), a: m.income, b: m.expenses, net: m.net }))}
      labels={{ a: t.income, b: t.expense, net: t.net }}
    />
  );
  const totals = (
    <>
      <Text style={{ color: theme.muted, fontSize: 12, marginBottom: 2 }}>{t.total}</Text>
      <Row label={t.income} cents={r.data.totals.income} />
      <Row label={t.expense} cents={r.data.totals.expenses} />
      <Row label={t.net} cents={r.data.totals.net} signed />
    </>
  );
  if (desktop) {
    return (
      <View style={{ flexDirection: "row", gap: 16, alignItems: "flex-start" }}>
        <Card style={{ flex: 2 }}>{chart}</Card>
        <Card style={{ flex: 1 }}>{totals}</Card>
      </View>
    );
  }
  return (
    <Card>
      {chart}
      <View style={{ marginTop: 12, borderTopWidth: 0.5, borderTopColor: theme.border, paddingTop: 8 }}>{totals}</View>
    </Card>
  );
}

function NetWorthView({ range }: { range: Range }) {
  const theme = useTheme();
  const desktop = useDesktop();
  const [width, setWidth] = useState(0);
  const r = useFetch<NetWorthReport>(`/reports/net-worth${qs(range)}`);
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  if (!r.data) return <Loading />;
  const last = r.data.points[r.data.points.length - 1];
  const chart = (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <LineChart width={width} points={r.data.points.map((p) => ({ key: p.month, label: monthLabel(p.month), value: p.net_worth, note: p.holdings_estimated ? t.estimated : undefined }))} />
    </View>
  );
  const totals = last ? (
    <>
      <Row label={t.kind_asset} cents={last.assets} />
      <Row label={t.kind_liability} cents={last.liabilities} signed />
      <Row label={t.netWorth} cents={last.net_worth} />
    </>
  ) : null;
  if (desktop) {
    return (
      <View style={{ flexDirection: "row", gap: 16, alignItems: "flex-start" }}>
        <Card style={{ flex: 2 }}>{chart}</Card>
        {totals ? <Card style={{ flex: 1 }}>{totals}</Card> : null}
      </View>
    );
  }
  return (
    <Card>
      {chart}
      {totals ? <View style={{ marginTop: 12, borderTopWidth: 0.5, borderTopColor: theme.border, paddingTop: 8 }}>{totals}</View> : null}
    </Card>
  );
}

function CompareView({ range }: { range: Range }) {
  const theme = useTheme();
  const prev = useMemo(() => previousRange(range), [range]);
  const cur = useFetch<SpendingReport>(`/reports/spending${qs({ ...range, type: "expense", level: "top" })}`);
  const old = useFetch<SpendingReport>(`/reports/spending${qs({ ...prev, type: "expense", level: "top" })}`);
  const err = cur.error || old.error;
  if (err) return <ErrorBox error={err} onRetry={() => (cur.reload(), old.reload())} />;
  if (!cur.data || !old.data) return <Loading />;
  const before = new Map(old.data.items.map((i) => [i.category_id, i.total]));
  const ids = new Set([...cur.data.items.map((i) => i.category_id), ...old.data.items.map((i) => i.category_id)]);
  const names = new Map([...old.data.items, ...cur.data.items].map((i) => [i.category_id, i.category]));
  const now = new Map(cur.data.items.map((i) => [i.category_id, i.total]));
  const rows = [...ids]
    .map((id) => ({ id, name: names.get(id)!, cur: now.get(id) ?? 0, prev: before.get(id) ?? 0 }))
    .sort((a, b) => Math.max(b.cur, b.prev) - Math.max(a.cur, a.prev));
  return (
    <Card>
      <Text style={{ color: theme.muted, fontSize: 12, marginBottom: 8 }}>
        {t.previous}: {prev.from} → {prev.to}
      </Text>
      <View style={{ flexDirection: "row", paddingBottom: 6, borderBottomWidth: 0.5, borderBottomColor: theme.border }}>
        <Text style={{ flex: 1, color: theme.muted, fontSize: 12 }}>{t.category}</Text>
        <Text style={{ width: 92, textAlign: "right", color: theme.muted, fontSize: 12 }}>{t.previous}</Text>
        <Text style={{ width: 92, textAlign: "right", color: theme.muted, fontSize: 12 }}>{t.current}</Text>
        <Text style={{ width: 62, textAlign: "right", color: theme.muted, fontSize: 12 }}>{t.change}</Text>
      </View>
      {rows.map((row) => {
        const diff = row.cur - row.prev;
        // A percentage only means something against a positive base (refunds can make a month negative).
        const pct = row.prev > 0 && row.cur >= 0 ? Math.round((diff / row.prev) * 100) : null;
        return (
          <Pressable key={row.id} onPress={() => openTransactions(row.name, { category_id: String(row.id), ...range })} style={{ flexDirection: "row", paddingVertical: 8, borderBottomWidth: 0.5, borderBottomColor: theme.border }}>
            <Text style={{ flex: 1, color: theme.text, fontSize: 13 }} numberOfLines={1}>
              {row.name}
            </Text>
            <Text style={{ width: 92, textAlign: "right", color: theme.muted, fontSize: 13, fontVariant: ["tabular-nums"] }}>{formatCents(row.prev)}</Text>
            <Text style={{ width: 92, textAlign: "right", color: theme.text, fontSize: 13, fontVariant: ["tabular-nums"] }}>{formatCents(row.cur)}</Text>
            {/* Spending more is shown in red, spending less in green. */}
            <Text style={{ width: 62, textAlign: "right", fontSize: 13, color: diff > 0 ? theme.negative : diff < 0 ? theme.positive : theme.muted }}>
              {pct != null ? `${pct > 0 ? "+" : ""}${pct}%` : diff ? `${diff > 0 ? "+" : "−"}${formatCompact(Math.abs(diff))}` : "—"}
            </Text>
          </Pressable>
        );
      })}
      <View style={{ flexDirection: "row", paddingTop: 8 }}>
        <Text style={{ flex: 1, color: theme.text, fontWeight: "700" }}>{t.total}</Text>
        <Text style={{ width: 92, textAlign: "right", color: theme.muted, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{formatCents(old.data.total)}</Text>
        <Text style={{ width: 92, textAlign: "right", color: theme.text, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{formatCents(cur.data.total)}</Text>
        <View style={{ width: 62 }} />
      </View>
    </Card>
  );
}

function Row({ label, cents, signed }: { label: string; cents: number; signed?: boolean }) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 3 }}>
      <Text style={{ color: theme.text, fontSize: 15 }}>{label}</Text>
      <Money cents={cents} colored={!!signed} style={{ color: theme.text, fontWeight: "700", fontSize: 15 }} />
    </View>
  );
}
