import { router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { HBarList, MonthBars, useSeries } from "../../components/charts";
import {
  NEW_REPORT,
  rangeLabel,
  ReportEditor,
} from "../../components/ReportEditor";
import { Card, ErrorBox, Loading, Money, Segmented } from "../../components/ui";
import { useApp, useFetch } from "../../lib/app-context";
import { confirm, notify } from "../../lib/confirm";
import { useDesktop } from "../../lib/desktop";
import { t } from "../../lib/i18n";
import { formatCents } from "../../lib/money";
import { monthAxis, monthLabel } from "../../lib/periods";
import { useTheme } from "../../lib/theme";
import type {
  CustomReportDefinition,
  CustomReportResult,
  ReportColumn,
  ReportSection,
  SavedReport,
} from "../../lib/types";

/**
 * A report built from a definition: a saved one (`id`), or an unsaved one passed in `def` (a drill-down, say), or a
 * new one (neither), which opens the editor first.
 */
export default function CustomReportScreen() {
  const {
    id,
    def: defParam,
    title,
  } = useLocalSearchParams<{ id?: string; def?: string; title?: string }>();
  const saved = useFetch<SavedReport>(id ? `/saved-reports/${id}` : null);
  if (id && saved.error)
    return <ErrorBox error={saved.error} onRetry={saved.reload} />;
  if (id && !saved.data) return <Loading />;
  const initial =
    saved.data?.definition ??
    (defParam ? (JSON.parse(defParam) as CustomReportDefinition) : null);
  return (
    <Report
      key={id ?? defParam ?? "new"}
      saved={saved.data ?? null}
      initial={initial ?? NEW_REPORT}
      title={saved.data?.name ?? title ?? t.newReport}
      isNew={!id && !defParam}
    />
  );
}

function Report({
  saved,
  initial,
  title,
  isNew,
}: {
  saved: SavedReport | null;
  initial: CustomReportDefinition;
  title: string;
  isNew: boolean;
}) {
  const theme = useTheme();
  const desktop = useDesktop();
  const { api, invalidate } = useApp();
  const [def, setDef] = useState(initial);
  const [editing, setEditing] = useState<null | "edit" | "saveAs">(
    isNew ? "edit" : null,
  );
  const dirty = JSON.stringify(def) !== JSON.stringify(initial);
  const result = useFetch<CustomReportResult>("/reports/custom", def);

  async function save(name: string, d: CustomReportDefinition, asNew: boolean) {
    try {
      const body = { name, definition: d };
      const r =
        asNew || !saved
          ? await api<SavedReport>("/saved-reports", { method: "POST", body })
          : await api<SavedReport>(`/saved-reports/${saved.id}`, {
              method: "PUT",
              body,
            });
      invalidate();
      if (asNew || !saved)
        router.replace({
          pathname: "/report/custom",
          params: { id: String(r.id) },
        });
    } catch (e) {
      notify(t.cr_save, (e as Error).message);
    }
  }
  async function remove() {
    if (
      !saved ||
      !(await confirm(t.cr_delete, t.cr_deleteConfirm(saved.name), t.cr_delete))
    )
      return;
    await api(`/saved-reports/${saved.id}`, { method: "DELETE" });
    invalidate();
    router.replace("/reports");
  }

  const actions = (
    <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
      <ToolButton label={t.cr_edit} onPress={() => setEditing("edit")} />
      {saved && dirty ? (
        <ToolButton
          label={t.cr_save}
          primary
          onPress={() => save(saved.name, def, false)}
        />
      ) : null}
      <ToolButton
        label={t.cr_saveAs}
        primary={!saved}
        onPress={() => setEditing("saveAs")}
      />
      {saved ? (
        <ToolButton label={t.cr_delete} danger onPress={remove} />
      ) : null}
    </View>
  );

  return (
    <ScrollView
      contentContainerStyle={
        desktop
          ? {
              padding: 20,
              paddingBottom: 40,
              width: "100%",
              maxWidth: 1400,
              alignSelf: "center",
            }
          : { padding: 12, paddingBottom: 40 }
      }
      refreshControl={
        <RefreshControl
          refreshing={false}
          onRefresh={invalidate}
          tintColor={theme.brand}
        />
      }
    >
      <Stack.Screen
        options={{ title: dirty && saved ? `${title} •` : title }}
      />
      <View
        style={{
          flexDirection: desktop ? "row" : "column",
          justifyContent: "space-between",
          alignItems: desktop ? "center" : "flex-start",
          gap: 10,
          marginBottom: 12,
        }}
      >
        <View>
          <Text style={{ color: theme.text, fontSize: 15, fontWeight: "600" }}>
            {kindLabel(def)} · {rangeLabel(def.range)}
            {def.kind === "comparison" && def.range2
              ? ` vs ${rangeLabel(def.range2)}`
              : ""}
          </Text>
          {result.data ? (
            <Text style={{ color: theme.muted, fontSize: 12, marginTop: 2 }}>
              {result.data.range.from} → {result.data.range.to}
              {!saved
                ? ` · ${t.cr_unsaved}`
                : saved.source?.startsWith("quicken:")
                  ? ` · ${t.cr_fromQuicken}`
                  : ""}
            </Text>
          ) : null}
        </View>
        {actions}
      </View>
      {result.error ? (
        <ErrorBox error={result.error} onRetry={result.reload} />
      ) : !result.data ? (
        <Loading />
      ) : (
        <ResultView def={def} result={result.data} />
      )}
      {editing ? (
        <ReportEditor
          initial={def}
          name={
            editing === "saveAs"
              ? saved
                ? `${saved.name} (2)`
                : ""
              : (saved?.name ?? "")
          }
          askName={editing === "saveAs"}
          onClose={() => {
            setEditing(null);
            if (isNew && !dirty && !saved) router.back();
          }}
          onDone={(d, name) => {
            setDef(d);
            setEditing(null);
            if (editing === "saveAs") save(name, d, true);
          }}
        />
      ) : null}
    </ScrollView>
  );
}

const kindLabel = (d: CustomReportDefinition) =>
  ({
    summary: t.cr_summary,
    comparison: t.cr_comparison,
    transactions: t.cr_transactions,
  })[d.kind];

function ToolButton({
  label,
  onPress,
  primary,
  danger,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  danger?: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({
        hovered,
        pressed,
      }: {
        hovered?: boolean;
        pressed: boolean;
      }) => ({
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 10,
        backgroundColor: primary
          ? theme.brand
          : hovered || pressed
            ? theme.border
            : theme.chip,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Text
        style={{
          color: primary
            ? theme.brandText
            : danger
              ? theme.negative
              : theme.text,
          fontWeight: "600",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

// --- results ----------------------------------------------------------------------------

function ResultView({
  def,
  result,
}: {
  def: CustomReportDefinition;
  result: CustomReportResult;
}) {
  if (result.kind === "transactions")
    return <TransactionsView result={result} />;
  if (!result.sections.length) return <Empty />;
  return (
    <>
      <SummaryChart def={def} result={result} />
      <SummaryTable def={def} result={result} />
    </>
  );
}

function Empty() {
  const theme = useTheme();
  return (
    <Card>
      <Text style={{ color: theme.muted, textAlign: "center", padding: 24 }}>
        {t.cr_empty}
      </Text>
    </Card>
  );
}

const sectionLabel = (k: ReportSection["key"]) =>
  ({
    income: t.cr_income,
    expense: t.cr_expense,
    uncategorized: t.cr_uncategorized,
  })[k];

const shortDate = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y, m - 1, day).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "2-digit",
  });
};
function columnLabel(c: ReportColumn, def: CustomReportDefinition) {
  if (def.kind === "comparison")
    return `${shortDate(c.from)} – ${shortDate(c.to)}`;
  if (def.interval === "month") return monthLabel(c.key);
  if (def.interval === "quarter") return c.key.replace("-Q", " T");
  if (def.interval === "year") return c.key;
  return t.cr_total;
}

/** A transactions report for one cell: same filters, that row's category or payee, that column's dates. */
function drill(
  def: CustomReportDefinition,
  section: ReportSection["key"],
  rowId: number | null,
  rowName: string,
  c: { from: string; to: string },
) {
  if (def.group_by === "payee" && rowId == null) return null;
  const d: CustomReportDefinition = {
    ...def,
    kind: "transactions",
    sort: "date",
    range: { preset: "custom", from: c.from, to: c.to },
    ...(def.group_by === "category"
      ? { categories: { mode: "include" as const, ids: [rowId ?? 0] } }
      : { payees: [rowId!] }),
  };
  delete d.range2;
  const name =
    rowName ||
    (section === "uncategorized" ? t.cr_uncategorized : t.cr_noPayee);
  return () =>
    router.push({
      pathname: "/report/custom",
      params: { def: JSON.stringify(d), title: name },
    });
}

function SummaryChart({
  def,
  result,
}: {
  def: CustomReportDefinition;
  result: Extract<CustomReportResult, { kind: "summary" | "comparison" }>;
}) {
  const keys = result.sections
    .map((s) => s.key)
    .filter((k) => k !== "uncategorized") as ("income" | "expense")[];
  const [series, setSeries] = useState<"income" | "expense" | "net">(
    keys.includes("expense") ? "expense" : (keys[0] ?? "net"),
  );
  const many = def.kind === "summary" && result.columns.length > 1;
  const section = result.sections.find((s) => s.key === series);
  const options = [
    ...keys.map((k) => ({ value: k, label: sectionLabel(k) })),
    ...(many ? [{ value: "net" as const, label: t.cr_net }] : []),
  ];
  if (!many && !section) return null;
  return (
    <Card style={{ marginBottom: 12 }}>
      {options.length > 1 ? (
        <View
          style={{
            marginBottom: 10,
            width: options.length * 110,
            maxWidth: "100%",
          }}
        >
          <Segmented value={series} onChange={setSeries} options={options} />
        </View>
      ) : null}
      {many ? (
        <MonthBars
          height={170}
          points={result.columns.map((c, i) => ({
            key: c.key,
            label: columnLabel(c, def),
            // Many months: label only each January, with its year.
            axisLabel:
              def.interval === "quarter" && result.columns.length > 12
                ? c.key.endsWith("Q1")
                  ? c.key.slice(0, 4)
                  : ""
                : def.interval === "year" && result.columns.length > 8
                  ? `’${c.key.slice(2)}`
                  : def.interval !== "month"
                    ? columnLabel(c, def)
                    : result.columns.length > 24
                      ? c.key.endsWith("-01")
                        ? c.key.slice(0, 4)
                        : ""
                      : monthAxis(c.key),
            value:
              series === "net"
                ? result.net.values[i]
                : (section?.totals[i] ?? 0),
          }))}
        />
      ) : section && def.kind === "comparison" ? (
        <PairBars
          labels={[
            columnLabel(result.columns[0], def),
            columnLabel(result.columns[1], def),
          ]}
          rows={section.rows.map((r) => ({
            key: String(r.id),
            label: r.name || sectionLabel(section.key),
            a: r.values[0],
            b: r.values[1],
          }))}
        />
      ) : section ? (
        <HBarList
          wide
          items={[...section.rows]
            .sort((a, b) => b.total - a.total)
            .slice(0, 12)
            .map((r) => ({
              key: String(r.id),
              label: r.name || sectionLabel(section.key),
              value: r.total,
            }))}
        />
      ) : null}
    </Card>
  );
}

/** Two bars per row, one per period, for the biggest rows of a comparison. */
function PairBars({
  rows,
  labels,
}: {
  rows: { key: string; label: string; a: number; b: number }[];
  labels: [string, string];
}) {
  const theme = useTheme();
  const desktop = useDesktop();
  const { s1, s2 } = useSeries();
  const top = [...rows]
    .sort((x, y) => Math.max(y.a, y.b) - Math.max(x.a, x.b))
    .slice(0, 12);
  const max = Math.max(
    1,
    ...top.flatMap((r) => [Math.abs(r.a), Math.abs(r.b)]),
  );
  const bar = (v: number, color: string) => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <View
        style={{
          flex: 1,
          height: 7,
          borderRadius: 4,
          backgroundColor: theme.chip,
        }}
      >
        <View
          style={{
            width: `${(Math.abs(v) / max) * 100}%`,
            height: 7,
            borderRadius: 4,
            backgroundColor: color,
          }}
        />
      </View>
      <Text
        style={{
          color: theme.text,
          fontSize: 12,
          width: 100,
          textAlign: "right",
        }}
      >
        {formatCents(v)}
      </Text>
    </View>
  );
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", gap: 16 }}>
        {[s1, s2].map((c, i) => (
          <View
            key={c}
            style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
          >
            <View
              style={{
                width: 10,
                height: 10,
                borderRadius: 3,
                backgroundColor: c,
              }}
            />
            <Text style={{ color: theme.muted, fontSize: 12 }}>
              {labels[i]}
            </Text>
          </View>
        ))}
      </View>
      {top.map((r) => (
        <View
          key={r.key}
          style={
            desktop
              ? { flexDirection: "row", alignItems: "center", gap: 12 }
              : { gap: 4 }
          }
        >
          <Text
            style={{
              color: theme.text,
              fontSize: 14,
              width: desktop ? 280 : undefined,
            }}
            numberOfLines={1}
          >
            {r.label}
          </Text>
          <View style={{ flex: desktop ? 1 : undefined, gap: 3 }}>
            {bar(r.a, s1)}
            {bar(r.b, s2)}
          </View>
        </View>
      ))}
    </View>
  );
}

const ROW_H = 34;

/** Names in a fixed column; the numbers scroll sideways when there are many periods. */
function SummaryTable({
  def,
  result,
}: {
  def: CustomReportDefinition;
  result: Extract<CustomReportResult, { kind: "summary" | "comparison" }>;
}) {
  const theme = useTheme();
  const desktop = useDesktop();
  const comparison = def.kind === "comparison";
  const withTotal = !comparison && result.columns.length > 1;
  const nameW = desktop ? 300 : 150;
  const colW = desktop ? 120 : 104;

  type Line = {
    kind: "head" | "row" | "total" | "net";
    label: string;
    values: number[];
    total?: number;
    section?: ReportSection["key"];
    id?: number | null;
  };
  const lines: Line[] = useMemo(() => {
    const out: Line[] = [];
    for (const s of result.sections) {
      out.push({ kind: "head", label: sectionLabel(s.key), values: [] });
      for (const r of s.rows)
        out.push({
          kind: "row",
          label:
            r.name ||
            (s.key === "uncategorized" ? t.cr_uncategorized : t.cr_noPayee),
          values: r.values,
          total: r.total,
          section: s.key,
          id: r.id,
        });
      out.push({
        kind: "total",
        label: `${t.cr_total} ${sectionLabel(s.key).toLowerCase()}`,
        values: s.totals,
        total: s.total,
        section: s.key,
      });
    }
    if (result.sections.length > 1)
      out.push({
        kind: "net",
        label: t.cr_net,
        values: result.net.values,
        total: result.net.total,
      });
    return out;
  }, [result]);

  const headers = [
    ...result.columns.map((c) => columnLabel(c, def)),
    ...(withTotal ? [t.cr_total] : []),
    ...(comparison ? [t.cr_difference, "%"] : []),
  ];
  const cells = (
    l: Line,
  ): { v: number | null; pct?: string; onPress?: (() => void) | null }[] => {
    const base: {
      v: number | null;
      pct?: string;
      onPress?: (() => void) | null;
    }[] = l.values.map((v, i) => ({
      v,
      onPress:
        l.kind === "row" && v !== 0
          ? drill(def, l.section!, l.id ?? null, l.label, result.columns[i])
          : null,
    }));
    if (withTotal)
      base.push({
        v: l.total ?? 0,
        onPress:
          l.kind === "row"
            ? drill(def, l.section!, l.id ?? null, l.label, result.range)
            : null,
      });
    if (comparison) {
      const [a, b] = l.values;
      base.push({ v: b - a, onPress: null });
      base.push({
        v: null,
        pct: a ? `${Math.round(((b - a) / Math.abs(a)) * 100)}%` : "—",
        onPress: null,
      });
    }
    return base;
  };
  const rowStyle = (l: Line) => ({
    height: ROW_H,
    justifyContent: "center" as const,
    borderBottomWidth: 0.5,
    borderBottomColor: theme.border,
    backgroundColor:
      l.kind === "head"
        ? theme.chip
        : l.kind === "net"
          ? theme.chip
          : "transparent",
  });
  const text = (l: Line) => ({
    color: l.kind === "head" ? theme.muted : theme.text,
    fontSize: l.kind === "head" ? 12 : 14,
    fontWeight: (l.kind === "row" ? "400" : "700") as "400" | "700",
  });

  return (
    <Card style={{ padding: 0, overflow: "hidden" }}>
      <View style={{ flexDirection: "row" }}>
        <View
          style={{
            width: nameW,
            borderRightWidth: 0.5,
            borderRightColor: theme.border,
          }}
        >
          <View
            style={{
              height: ROW_H,
              justifyContent: "center",
              paddingHorizontal: 12,
              borderBottomWidth: 0.5,
              borderBottomColor: theme.border,
            }}
          />
          {lines.map((l, i) => (
            <View key={i} style={[rowStyle(l), { paddingHorizontal: 12 }]}>
              <Text style={text(l)} numberOfLines={1}>
                {l.kind === "head" ? l.label.toUpperCase() : l.label}
              </Text>
            </View>
          ))}
        </View>
        <ScrollView
          horizontal
          style={{ flex: 1 }}
          contentContainerStyle={{ flexGrow: 1 }}
        >
          <View style={{ flexGrow: 1 }}>
            <View
              style={{
                flexDirection: "row",
                height: ROW_H,
                borderBottomWidth: 0.5,
                borderBottomColor: theme.border,
              }}
            >
              {headers.map((h, i) => (
                <View
                  key={i}
                  style={{
                    width: colW,
                    flexGrow: 1,
                    justifyContent: "center",
                    paddingHorizontal: 10,
                  }}
                >
                  <Text
                    style={{
                      color: theme.muted,
                      fontSize: 12,
                      fontWeight: "700",
                      textAlign: "right",
                    }}
                    numberOfLines={1}
                  >
                    {h}
                  </Text>
                </View>
              ))}
            </View>
            {lines.map((l, i) => (
              <View key={i} style={[rowStyle(l), { flexDirection: "row" }]}>
                {l.kind === "head"
                  ? null
                  : cells(l).map((c, j) => (
                      <Pressable
                        key={j}
                        disabled={!c.onPress}
                        onPress={c.onPress ?? undefined}
                        style={({ hovered }: { hovered?: boolean }) => ({
                          width: colW,
                          flexGrow: 1,
                          height: ROW_H - 1,
                          justifyContent: "center",
                          paddingHorizontal: 10,
                          backgroundColor:
                            hovered && c.onPress ? theme.chip : "transparent",
                        })}
                      >
                        {c.v == null ? (
                          <Text
                            style={{
                              color: theme.muted,
                              textAlign: "right",
                              fontSize: 13,
                            }}
                          >
                            {c.pct}
                          </Text>
                        ) : c.v === 0 && l.kind === "row" ? (
                          <Text
                            style={{ color: theme.muted, textAlign: "right" }}
                          >
                            –
                          </Text>
                        ) : l.kind === "net" ||
                          l.section === "uncategorized" ? (
                          <Money
                            cents={c.v}
                            style={{ ...text(l), textAlign: "right" }}
                          />
                        ) : (
                          <Text style={{ ...text(l), textAlign: "right" }}>
                            {formatCents(c.v)}
                          </Text>
                        )}
                      </Pressable>
                    ))}
              </View>
            ))}
          </View>
        </ScrollView>
      </View>
    </Card>
  );
}

function TransactionsView({
  result,
}: {
  result: Extract<CustomReportResult, { kind: "transactions" }>;
}) {
  const theme = useTheme();
  const desktop = useDesktop();
  if (!result.count) return <Empty />;
  const open = (id: number) =>
    router.push({ pathname: "/transaction/edit", params: { id: String(id) } });
  const cols = desktop
    ? [{ w: 100 }, { w: 150 }, { w: 200 }, { w: 240 }, { flex: 1 }, { w: 130 }]
    : [];
  return (
    <>
      <Text style={{ color: theme.muted, fontSize: 13, marginBottom: 8 }}>
        {t.cr_count(result.count)}
        {result.truncated ? ` · ${t.cr_truncated(result.count)}` : ""}
      </Text>
      {desktop ? (
        <View
          style={{
            flexDirection: "row",
            paddingHorizontal: 12,
            paddingBottom: 6,
          }}
        >
          {[
            t.cr_sortDate,
            t.tableAccount,
            t.tablePayee,
            t.tableCategory,
            t.notes,
            t.tableAmount,
          ].map((h, i) => (
            <Text
              key={h}
              style={{
                color: theme.muted,
                fontSize: 12,
                fontWeight: "700",
                width: cols[i].w,
                flex: cols[i].flex,
                textAlign: i === 5 ? "right" : "left",
              }}
            >
              {h}
            </Text>
          ))}
        </View>
      ) : null}
      {result.groups.map((g) => (
        <Card
          key={g.key}
          style={{ padding: 0, marginBottom: 12, overflow: "hidden" }}
        >
          {g.name || result.groups.length > 1 ? (
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                padding: 10,
                paddingHorizontal: 12,
                backgroundColor: theme.chip,
              }}
            >
              <Text style={{ color: theme.text, fontWeight: "700" }}>
                {g.name || t.cr_uncategorized}
              </Text>
              <Money cents={g.total} style={{ fontWeight: "700" }} />
            </View>
          ) : null}
          {g.lines.map((l) => (
            <Pressable
              key={l.split_id}
              onPress={() => open(l.transaction_id)}
              style={({ hovered }: { hovered?: boolean }) => ({
                flexDirection: "row",
                alignItems: "center",
                paddingHorizontal: 12,
                paddingVertical: desktop ? 7 : 10,
                borderTopWidth: 0.5,
                borderTopColor: theme.border,
                backgroundColor: hovered ? theme.chip : "transparent",
              })}
            >
              {desktop ? (
                <>
                  <Text style={{ color: theme.text, width: 100 }}>
                    {l.date}
                  </Text>
                  <Text
                    style={{ color: theme.text, width: 150 }}
                    numberOfLines={1}
                  >
                    {l.account}
                  </Text>
                  <Text
                    style={{ color: theme.text, width: 200 }}
                    numberOfLines={1}
                  >
                    {l.payee ?? ""}
                  </Text>
                  <Text
                    style={{
                      color: l.category ? theme.text : theme.muted,
                      width: 240,
                    }}
                    numberOfLines={1}
                  >
                    {l.category ?? t.cr_uncategorized}
                  </Text>
                  <Text
                    style={{ color: theme.muted, flex: 1 }}
                    numberOfLines={1}
                  >
                    {l.memo ?? ""}
                  </Text>
                  <Money
                    cents={l.amount}
                    style={{ width: 130, textAlign: "right" }}
                  />
                </>
              ) : (
                <>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{ color: theme.text, fontSize: 15 }}
                      numberOfLines={1}
                    >
                      {l.payee || l.memo || "—"}
                    </Text>
                    <Text
                      style={{ color: theme.muted, fontSize: 12 }}
                      numberOfLines={1}
                    >
                      {l.date} · {l.account} ·{" "}
                      {l.category ?? t.cr_uncategorized}
                    </Text>
                  </View>
                  <Money cents={l.amount} />
                </>
              )}
            </Pressable>
          ))}
          {g.name || result.groups.length > 1 ? null : (
            <View
              style={{
                flexDirection: "row",
                justifyContent: "flex-end",
                padding: 10,
                borderTopWidth: 0.5,
                borderTopColor: theme.border,
              }}
            >
              <Money cents={g.total} style={{ fontWeight: "700" }} />
            </View>
          )}
        </Card>
      ))}
    </>
  );
}
