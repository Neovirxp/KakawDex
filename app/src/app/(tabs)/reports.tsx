import { useMemo, useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { GroupedBars, HBarList, LineChart } from "../../components/charts";
import { Card, ErrorBox, Loading, Money, Segmented } from "../../components/ui";
import { useApp, useFetch } from "../../lib/app-context";
import { qs } from "../../lib/api";
import { t } from "../../lib/i18n";
import type { CashflowReport, NetWorthReport, SpendingReport } from "../../lib/types";
import { useTheme } from "../../lib/theme";

type Period = "month" | "3m" | "12m" | "ytd";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function rangeFor(p: Period) {
  const now = new Date();
  const to = iso(now);
  const start =
    p === "month" ? new Date(now.getFullYear(), now.getMonth(), 1)
    : p === "3m" ? new Date(now.getFullYear(), now.getMonth() - 2, 1)
    : p === "12m" ? new Date(now.getFullYear(), now.getMonth() - 11, 1)
    : new Date(now.getFullYear(), 0, 1);
  return { from: iso(start), to };
}

const monthAxis = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "short" }).replace(".", "");
};

const monthLabel = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "short", year: "2-digit" });
};

export default function Reports() {
  const theme = useTheme();
  const { invalidate } = useApp();
  const [period, setPeriod] = useState<Period>("12m");
  const [width, setWidth] = useState(0);
  const range = useMemo(() => rangeFor(period), [period]);

  const spending = useFetch<SpendingReport>(`/reports/spending${qs({ ...range, type: "expense", level: "top" })}`);
  const cash = useFetch<CashflowReport>(`/reports/cashflow${qs(range)}`);
  // Net worth always gets at least a year of history so the line has a shape.
  const nwRange = period === "month" || period === "3m" ? rangeFor("12m") : range;
  const nw = useFetch<NetWorthReport>(`/reports/net-worth${qs(nwRange)}`);

  const err = spending.error || cash.error || nw.error;
  const loading = spending.loading || cash.loading || nw.loading;

  return (
    <ScrollView contentContainerStyle={{ padding: 12, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={loading} onRefresh={invalidate} tintColor={theme.brand} />}>
      <Segmented
        value={period}
        onChange={setPeriod}
        options={[
          { value: "month", label: t.thisMonth },
          { value: "3m", label: t.last3 },
          { value: "12m", label: t.last12 },
          { value: "ytd", label: t.thisYear },
        ]}
      />
      {err ? <ErrorBox error={err} onRetry={invalidate} /> : null}

      <Card style={{ marginTop: 12 }}>
        <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
          <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "700", textTransform: "uppercase" }}>{t.netWorth}</Text>
          {nw.data ? (
            <LineChart
              width={width}
              points={nw.data.points.map((p) => ({ key: p.month, label: monthLabel(p.month), value: p.net_worth, note: p.holdings_estimated ? t.estimated : undefined }))}
            />
          ) : (
            <Loading />
          )}
        </View>
      </Card>

      <Card style={{ marginTop: 12 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8 }}>
          <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "700", textTransform: "uppercase" }}>{t.spending}</Text>
          {spending.data ? <Money cents={spending.data.total} colored={false} style={{ color: theme.text, fontWeight: "700", fontSize: 16 }} /> : null}
        </View>
        {spending.data ? (
          spending.data.items.length ? (
            <HBarList items={spending.data.items.slice(0, 12).map((i) => ({ key: String(i.category_id), label: i.category, value: i.total }))} />
          ) : (
            <Text style={{ color: theme.muted }}>{t.noTransactions}</Text>
          )
        ) : (
          <Loading />
        )}
      </Card>

      <Card style={{ marginTop: 12 }}>
        <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "700", textTransform: "uppercase", marginBottom: 8 }}>{t.incomeVsExpenses}</Text>
        {cash.data ? (
          <>
            <GroupedBars
              months={cash.data.months.map((m) => ({ key: m.month, label: monthLabel(m.month), axisLabel: monthAxis(m.month), a: m.income, b: m.expenses, net: m.net }))}
              labels={{ a: t.income, b: t.expense, net: t.net }}
            />
            <View style={{ marginTop: 12, borderTopWidth: 0.5, borderTopColor: theme.border, paddingTop: 8 }}>
              <Text style={{ color: theme.muted, fontSize: 12, marginBottom: 2 }}>{t.total}</Text>
              <Stat label={t.income} cents={cash.data.totals.income} />
              <Stat label={t.expense} cents={cash.data.totals.expenses} />
              <Stat label={t.net} cents={cash.data.totals.net} signed />
            </View>
          </>
        ) : (
          <Loading />
        )}
      </Card>
    </ScrollView>
  );
}

function Stat({ label, cents, signed }: { label: string; cents: number; signed?: boolean }) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 3 }}>
      <Text style={{ color: theme.text, fontSize: 15 }}>{label}</Text>
      <Money cents={cents} colored={!!signed} sign={signed} style={{ color: theme.text, fontWeight: "700", fontSize: 15 }} />
    </View>
  );
}
