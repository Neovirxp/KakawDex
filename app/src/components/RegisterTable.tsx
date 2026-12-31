import { Pressable, Text, View, type TextStyle } from "react-native";
import { t } from "../lib/i18n";
import { formatCents } from "../lib/money";
import type { TransactionSort } from "../lib/sort";
import { useTheme } from "../lib/theme";
import type { RegisterRow } from "../lib/types";
import { STATUS_MARK } from "./shared";

/** Column widths for the desktop register, after Quicken's: fixed money columns, flexible text ones. */
export const COLS = {
  status: { width: 30 },
  date: { width: 96 },
  num: { width: 56 },
  payee: { flex: 3 },
  category: { flex: 3 },
  memo: { flex: 2 },
  payment: { width: 120 },
  deposit: { width: 120 },
  balance: { width: 130 },
} as const;

export const cell: TextStyle = { fontSize: 13, paddingHorizontal: 8, fontVariant: ["tabular-nums"] };

export function RegisterHeader({ sort, onSort, showBalance }: { sort: TransactionSort; onSort: (s: TransactionSort) => void; showBalance: boolean }) {
  const theme = useTheme();
  const head = (label: string, style: object, next?: TransactionSort, active?: boolean, arrow?: string, right?: boolean) => (
    <Pressable
      disabled={!next}
      onPress={() => next && onSort(next)}
      accessibilityRole={next ? "button" : undefined}
      style={[style, { paddingVertical: 8 }]}
    >
      <Text style={[cell, { color: active ? theme.brand : theme.muted, fontWeight: "700", fontSize: 12, textAlign: right ? "right" : "left" }]} numberOfLines={1}>
        {label}
        {active ? ` ${arrow}` : ""}
      </Text>
    </Pressable>
  );
  const dateActive = sort.startsWith("date");
  return (
    <View style={{ flexDirection: "row", borderBottomWidth: 1, borderBottomColor: theme.border, backgroundColor: theme.bg }}>
      {head("", COLS.status)}
      {head(t.date, COLS.date, sort === "date_desc" ? "date_asc" : "date_desc", dateActive, sort === "date_desc" ? "▼" : "▲")}
      {head(t.colNum, COLS.num)}
      {head(t.payee, COLS.payee, "payee_asc", sort === "payee_asc", "▲")}
      {head(t.category, COLS.category)}
      {head(t.memo, COLS.memo)}
      {head(t.colPayment, COLS.payment, "amount_asc", sort === "amount_asc", "▼", true)}
      {head(t.colDeposit, COLS.deposit, "amount_desc", sort === "amount_desc", "▼", true)}
      {head(showBalance ? t.colBalance : "", COLS.balance, undefined, false, "", true)}
    </View>
  );
}

export function RegisterTableRow({
  row,
  index,
  showBalance,
  onOpen,
  onToggleStatus,
}: {
  row: RegisterRow;
  index: number;
  showBalance: boolean;
  onOpen: () => void;
  onToggleStatus: () => void;
}) {
  const theme = useTheme();
  const muted = row.date > new Date().toISOString().slice(0, 10); // future-dated, like Quicken's scheduled rows
  const text = { color: muted ? theme.muted : theme.text };
  return (
    <Pressable
      onPress={onOpen}
      style={({ hovered }: { hovered?: boolean }) => ({
        flexDirection: "row",
        alignItems: "center",
        minHeight: 32,
        backgroundColor: hovered ? theme.chip : index % 2 ? theme.bg : theme.card,
        borderBottomWidth: 0.5,
        borderBottomColor: theme.border,
      })}
    >
      <Pressable
        onPress={onToggleStatus}
        accessibilityRole="button"
        accessibilityLabel={`${t.status}: ${t[`status_${row.status}`]}`}
        // @ts-expect-error title is a web-only prop (native tooltip)
        title={t.clearedHint}
        style={[COLS.status, { alignSelf: "stretch", justifyContent: "center" }]}
      >
        <Text style={[cell, { color: row.status === "reconciled" ? theme.positive : theme.muted, fontWeight: "700", textAlign: "center" }]}>
          {STATUS_MARK[row.status] || "·"}
        </Text>
      </Pressable>
      <Text style={[cell, COLS.date, text]}>{row.date}</Text>
      <Text style={[cell, COLS.num, { color: theme.muted }]} numberOfLines={1}>
        {row.check_number ?? ""}
      </Text>
      <Text style={[cell, COLS.payee, text]} numberOfLines={1}>
        {row.payee ?? ""}
      </Text>
      <Text style={[cell, COLS.category, { color: row.category_label ? theme.text : theme.muted }]} numberOfLines={1}>
        {row.category_label ?? t.uncategorized}
      </Text>
      <Text style={[cell, COLS.memo, { color: theme.muted }]} numberOfLines={1}>
        {row.memo ?? ""}
      </Text>
      <Text style={[cell, COLS.payment, text, { textAlign: "right" }]}>{row.amount < 0 ? formatCents(-row.amount) : ""}</Text>
      <Text style={[cell, COLS.deposit, { textAlign: "right", color: muted ? theme.muted : theme.positive }]}>{row.amount > 0 ? formatCents(row.amount) : ""}</Text>
      <Text style={[cell, COLS.balance, { textAlign: "right", color: (row.running_balance ?? 0) < 0 ? theme.negative : theme.text }]}>
        {showBalance && row.running_balance != null ? formatCents(row.running_balance) : ""}
      </Text>
    </Pressable>
  );
}
