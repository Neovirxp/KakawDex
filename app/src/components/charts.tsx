import { useMemo, useState } from "react";
import { Pressable, Text, useColorScheme, View } from "react-native";
import Svg, { Circle, Line, Polyline } from "react-native-svg";
import { useFetch } from "../lib/app-context";
import { qs } from "../lib/api";
import { formatCents, formatCompact } from "../lib/money";
import { monthLabel, rangeFor } from "../lib/periods";
import type { BalancesReport } from "../lib/types";
import { useTheme } from "../lib/theme";

// Validated categorical slots (dataviz reference palette), selected per mode.
export function useSeries() {
  const dark = useColorScheme() === "dark";
  return dark ? { s1: "#338ced", s2: "#e76624" } : { s1: "#257de0", s2: "#f47230" };
}

/** Horizontal bars, one series: label, bar, value. Values are always printed (no color-only reading). */
export function HBarList({ items, onPress, wide }: { items: { key: string; label: string; value: number }[]; onPress?: (key: string) => void; wide?: boolean }) {
  const theme = useTheme();
  const { s1 } = useSeries();
  const max = Math.max(1, ...items.map((i) => i.value));
  const total = items.reduce((s, i) => s + Math.max(0, i.value), 0);
  if (wide) {
    // Desktop: one line per item, label | bar | amount | share.
    return (
      <View>
        {items.map((i) => (
          <Pressable
            key={i.key}
            onPress={() => onPress?.(i.key)}
            disabled={!onPress}
            style={({ hovered }: { hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 7, paddingHorizontal: 6, borderRadius: 6, backgroundColor: hovered ? theme.chip : "transparent" })}
          >
            <Text style={{ color: theme.text, fontSize: 14, width: 280 }} numberOfLines={1}>
              {i.label}
            </Text>
            <View style={{ flex: 1, height: 10, borderRadius: 5, backgroundColor: theme.chip }}>
              <View style={{ width: `${Math.max(0.5, (Math.max(0, i.value) / max) * 100)}%`, height: 10, borderRadius: 5, backgroundColor: s1 }} />
            </View>
            <Text style={{ color: theme.text, fontSize: 14, width: 120, textAlign: "right", fontVariant: ["tabular-nums"] }}>{formatCents(i.value)}</Text>
            <Text style={{ color: theme.muted, fontSize: 13, width: 52, textAlign: "right", fontVariant: ["tabular-nums"] }}>
              {total > 0 && i.value > 0 ? `${Math.round((i.value / total) * 100)}%` : ""}
            </Text>
          </Pressable>
        ))}
      </View>
    );
  }
  return (
    <View>
      {items.map((i) => (
        <Pressable key={i.key} onPress={() => onPress?.(i.key)} disabled={!onPress} style={{ paddingVertical: 7 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4 }}>
            <Text style={{ color: theme.text, fontSize: 14, flex: 1, paddingRight: 8 }} numberOfLines={1}>
              {i.label}
            </Text>
            <Text style={{ color: theme.text, fontSize: 14, fontVariant: ["tabular-nums"] }}>{formatCents(i.value)}</Text>
          </View>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: theme.chip }}>
            <View style={{ width: `${Math.max(1, (i.value / max) * 100)}%`, height: 8, borderRadius: 4, backgroundColor: s1 }} />
          </View>
        </Pressable>
      ))}
    </View>
  );
}

/** Grouped vertical bars (income vs expenses) per month. Tap a month to read its values. */
export function GroupedBars({
  months,
  labels,
}: {
  months: { key: string; label: string; axisLabel: string; a: number; b: number; net: number }[];
  labels: { a: string; b: string; net: string };
}) {
  const theme = useTheme();
  const { s1, s2 } = useSeries();
  const [sel, setSel] = useState<string | null>(null);
  const max = Math.max(1, ...months.flatMap((m) => [m.a, m.b]));
  const H = 140;
  const active = months.find((m) => m.key === sel) ?? months[months.length - 1];
  return (
    <View>
      <View style={{ flexDirection: "row", gap: 16, marginBottom: 10 }}>
        <Legend color={s1} label={labels.a} />
        <Legend color={s2} label={labels.b} />
      </View>
      <View style={{ flexDirection: "row", alignItems: "flex-end", height: H, borderBottomWidth: 1, borderBottomColor: theme.border }}>
        {months.map((m) => {
          const isSel = active?.key === m.key;
          return (
            <Pressable key={m.key} onPress={() => setSel(m.key)} style={{ flex: 1, height: H, flexDirection: "row", alignItems: "flex-end", justifyContent: "center", gap: 2, opacity: isSel ? 1 : 0.55 }}>
              <View style={{ width: "34%", maxWidth: 14, height: Math.max(m.a ? 2 : 0, (m.a / max) * H), backgroundColor: s1, borderTopLeftRadius: 4, borderTopRightRadius: 4 }} />
              <View style={{ width: "34%", maxWidth: 14, height: Math.max(m.b ? 2 : 0, (m.b / max) * H), backgroundColor: s2, borderTopLeftRadius: 4, borderTopRightRadius: 4 }} />
            </Pressable>
          );
        })}
      </View>
      <View style={{ flexDirection: "row" }}>
        {months.map((m, idx) => (
          <Text key={m.key} style={{ flex: 1, textAlign: "center", color: theme.muted, fontSize: 10, marginTop: 4 }} numberOfLines={1} ellipsizeMode="clip">
            {months.length <= 6 || idx % Math.ceil(months.length / 6) === 0 ? m.axisLabel : ""}
          </Text>
        ))}
      </View>
      {active ? (
        <View style={{ marginTop: 12, padding: 10, borderRadius: 10, backgroundColor: theme.chip }}>
          <Text style={{ color: theme.text, fontWeight: "600", marginBottom: 4 }}>{active.label}</Text>
          <ValueRow color={s1} label={labels.a} value={formatCents(active.a)} />
          <ValueRow color={s2} label={labels.b} value={formatCents(active.b)} />
          <ValueRow label={labels.net} value={formatCents(active.net, { sign: true })} />
        </View>
      ) : null}
    </View>
  );
}

/** Single-series line over time with a tap-to-read marker. */
export function LineChart({ points, width }: { points: { key: string; label: string; value: number; note?: string }[]; width: number }) {
  const theme = useTheme();
  const { s1 } = useSeries();
  const [sel, setSel] = useState<number | null>(null);
  if (points.length === 0 || width <= 0) return null;
  const H = 150;
  const pad = { top: 10, bottom: 10, left: 4, right: 4 };
  const vals = points.map((p) => p.value);
  let min = Math.min(...vals);
  let max = Math.max(...vals);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const x = (i: number) => pad.left + (points.length === 1 ? (width - pad.left - pad.right) / 2 : (i / (points.length - 1)) * (width - pad.left - pad.right));
  const y = (v: number) => pad.top + (1 - (v - min) / (max - min)) * (H - pad.top - pad.bottom);
  const idx = sel ?? points.length - 1;
  const p = points[idx];
  return (
    <View>
      <Text style={{ color: theme.muted, fontSize: 11, marginTop: 6 }}>{formatCompact(max)}</Text>
      <View
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={(e) => setSel(nearest(e.nativeEvent.locationX))}
        onResponderMove={(e) => setSel(nearest(e.nativeEvent.locationX))}
      >
        <Svg width={width} height={H}>
          <Line x1={0} x2={width} y1={y(min)} y2={y(min)} stroke={theme.border} strokeWidth={1} />
          <Polyline points={points.map((pt, i) => `${x(i)},${y(pt.value)}`).join(" ")} fill="none" stroke={s1} strokeWidth={2} strokeLinejoin="round" />
          <Line x1={x(idx)} x2={x(idx)} y1={pad.top} y2={H - pad.bottom} stroke={theme.muted} strokeWidth={1} strokeDasharray="3 3" />
          <Circle cx={x(idx)} cy={y(p.value)} r={5} fill={s1} stroke={theme.card} strokeWidth={2} />
        </Svg>
      </View>
      <Text style={{ color: theme.muted, fontSize: 11 }}>{formatCompact(min)}</Text>
      <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 4, borderTopWidth: 0 }}>
        <Text style={{ color: theme.muted, fontSize: 11 }}>{points[0].label}</Text>
        <Text style={{ color: theme.muted, fontSize: 11 }}>{points[points.length - 1].label}</Text>
      </View>
      <View style={{ marginTop: 10, padding: 10, borderRadius: 10, backgroundColor: theme.chip }}>
        <Text style={{ color: theme.text, fontWeight: "600" }}>
          {p.label}: {formatCents(p.value)}
        </Text>
        {p.note ? <Text style={{ color: theme.muted, fontSize: 12, marginTop: 2 }}>{p.note}</Text> : null}
      </View>
    </View>
  );

  function nearest(px: number) {
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    return best;
  }
}

/**
 * One value per month as vertical bars, with an optional reference line (a budget) and tap/hover to read a
 * month. Negative values hang below the baseline. The selected month is solid, the rest faded.
 */
export function MonthBars({
  points,
  reference,
  referenceLabel,
  height = 140,
  selectedKey,
  onSelect,
}: {
  points: { key: string; label: string; axisLabel: string; value: number }[];
  reference?: number | null;
  referenceLabel?: string;
  height?: number;
  selectedKey?: string;
  onSelect?: (key: string) => void;
}) {
  const theme = useTheme();
  const { s1 } = useSeries();
  const [hover, setHover] = useState<string | null>(null);
  const [own, setOwn] = useState<string | null>(null);
  if (!points.length) return null;
  const sel = hover ?? selectedKey ?? own ?? points[points.length - 1].key;
  const active = points.find((p) => p.key === sel) ?? points[points.length - 1];
  const top = Math.max(0, reference ?? 0, ...points.map((p) => p.value));
  const bottom = Math.min(0, ...points.map((p) => p.value));
  const span = top - bottom || 1;
  const H = height;
  const zero = (top / span) * H;
  const refY = reference != null && reference > 0 ? ((top - reference) / span) * H : null;
  return (
    <View>
      <View style={{ height: H, flexDirection: "row", alignItems: "stretch" }}>
        {points.map((p) => {
          const h = Math.max(p.value ? 2 : 0, (Math.abs(p.value) / span) * H);
          const isSel = p.key === active.key;
          return (
            <Pressable
              key={p.key}
              accessibilityLabel={`${p.label}: ${formatCents(p.value)}`}
              onPress={() => (onSelect ? onSelect(p.key) : setOwn(p.key))}
              onHoverIn={() => setHover(p.key)}
              onHoverOut={() => setHover(null)}
              style={{ flex: 1, alignItems: "center" }}
            >
              <View
                style={{
                  position: "absolute",
                  top: p.value >= 0 ? zero - h : zero,
                  width: "62%",
                  maxWidth: 28,
                  height: h,
                  backgroundColor: s1,
                  opacity: isSel ? 1 : 0.45,
                  borderTopLeftRadius: p.value >= 0 ? 4 : 0,
                  borderTopRightRadius: p.value >= 0 ? 4 : 0,
                  borderBottomLeftRadius: p.value < 0 ? 4 : 0,
                  borderBottomRightRadius: p.value < 0 ? 4 : 0,
                }}
              />
            </Pressable>
          );
        })}
        <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: zero, height: 1, backgroundColor: theme.border }} />
        {refY != null ? (
          <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: refY, borderTopWidth: 1.5, borderStyle: "dashed", borderColor: theme.text, opacity: 0.55 }} />
        ) : null}
      </View>
      <View style={{ flexDirection: "row" }}>
        {points.map((p, idx) => (
          <Text key={p.key} style={{ flex: 1, textAlign: "center", color: p.key === active.key ? theme.text : theme.muted, fontSize: 10, marginTop: 4 }} numberOfLines={1} ellipsizeMode="clip">
            {points.length <= 12 || idx % Math.ceil(points.length / 12) === 0 ? p.axisLabel : ""}
          </Text>
        ))}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", marginTop: 8, gap: 12 }}>
        <Text style={{ color: theme.text, fontWeight: "600", flex: 1 }}>
          {active.label}: {formatCents(active.value)}
        </Text>
        {refY != null && referenceLabel ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View style={{ width: 16, borderTopWidth: 1.5, borderStyle: "dashed", borderColor: theme.text, opacity: 0.55 }} />
            <Text style={{ color: theme.muted, fontSize: 12 }}>{referenceLabel}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** A tiny trend line for a table cell: no axes, the last point marked. Colour follows the change (up/down). */
export function Sparkline({ values, width = 120, height = 26 }: { values: number[]; width?: number; height?: number }) {
  const theme = useTheme();
  const { s1 } = useSeries();
  if (values.length < 2) return <View style={{ width, height }} />;
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const x = (i: number) => 2 + (i / (values.length - 1)) * (width - 6);
  const y = (v: number) => 3 + (1 - (v - min) / (max - min)) * (height - 6);
  const last = values.length - 1;
  return (
    <Svg width={width} height={height} accessibilityLabel={`${formatCents(values[0])} → ${formatCents(values[last])}`}>
      <Polyline points={values.map((v, i) => `${x(i)},${y(v)}`).join(" ")} fill="none" stroke={s1} strokeWidth={1.5} strokeLinejoin="round" />
      <Circle cx={x(last)} cy={y(values[last])} r={2.5} fill={s1} stroke={theme.card} strokeWidth={1} />
    </Svg>
  );
}

/** Month-end balances of the last 12 months, per account (all visible ones, or just `accountId`). */
export function useBalances(accountId?: number | null) {
  const range = useMemo(() => rangeFor("12m"), []);
  // null = don't fetch (e.g. the chart is hidden).
  return useFetch<BalancesReport>(accountId === null ? null : `/reports/balances${qs({ ...range, account_id: accountId })}`);
}

/** Balance over the last 12 months for one account, or the sum of several. */
export function BalanceChart({ data, ids }: { data: BalancesReport | undefined; ids?: number[] }) {
  const [width, setWidth] = useState(0);
  const accounts = data ? (ids ? data.accounts.filter((a) => ids.includes(a.id)) : data.accounts) : [];
  const points = (data?.months ?? []).map((m, i) => ({
    key: m,
    label: monthLabel(m),
    value: accounts.reduce((s, a) => s + a.balances[i], 0),
  }));
  // The measuring view is there from the start, so its width is known by the time the data arrives.
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ minHeight: 190 }}>
      {points.length && width > 0 ? <LineChart width={width} points={points} /> : null}
    </View>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: color }} />
      <Text style={{ color: theme.text, fontSize: 13 }}>{label}</Text>
    </View>
  );
}

function ValueRow({ color, label, value }: { color?: string; label: string; value: string }) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {color ? <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: color }} /> : <View style={{ width: 8 }} />}
        <Text style={{ color: theme.text, fontSize: 13 }}>{label}</Text>
      </View>
      <Text style={{ color: theme.text, fontSize: 13, fontVariant: ["tabular-nums"] }}>{value}</Text>
    </View>
  );
}
