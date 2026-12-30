import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { t } from "../lib/i18n";
import { centsToInput, formatCents, parseAmount, tidyAmountText } from "../lib/money";
import type { Account, Category } from "../lib/types";
import { useTheme } from "../lib/theme";
import { CategoryPicker, type CategoryChoice } from "./pickers";

export interface SplitLine {
  key: string;
  amountText: string;
  /** true = money leaving the account on this line */
  outflow: boolean;
  choice: CategoryChoice | null;
  memo: string;
}

let seq = 0;
export const newLine = (outflow: boolean, cents?: number): SplitLine => ({
  key: `l${++seq}`,
  amountText: cents ? centsToInput(cents) : "",
  outflow,
  choice: null,
  memo: "",
});

export const lineCents = (l: SplitLine): number | null => {
  const v = parseAmount(l.amountText);
  return v == null ? null : l.outflow ? -v : v;
};

/**
 * Lines of a split transaction. Each line is a category or a transfer, with its own
 * direction, so e.g. a paycheck can be salary minus taxes.
 */
export function SplitEditor({
  lines,
  onChange,
  totalCents,
  outflowDefault,
  categories,
  accounts,
  accountId,
}: {
  lines: SplitLine[];
  onChange: (lines: SplitLine[]) => void;
  totalCents: number;
  outflowDefault: boolean;
  categories: Category[];
  accounts: Account[];
  accountId: number | null;
}) {
  const theme = useTheme();
  const [pickingFor, setPickingFor] = useState<string | null>(null);
  const assigned = lines.reduce((s, l) => s + (lineCents(l) ?? 0), 0);
  const remainder = totalCents - assigned;
  const update = (key: string, patch: Partial<SplitLine>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  function assignRemainder() {
    if (!remainder) return;
    const empty = lines.find((l) => !parseAmount(l.amountText));
    const outflow = remainder < 0;
    if (empty) update(empty.key, { amountText: centsToInput(remainder), outflow });
    else onChange([...lines, newLine(outflow, remainder)]);
  }

  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={{ color: theme.muted, fontSize: 13, marginBottom: 6 }}>{t.split}</Text>
      {lines.map((l, i) => (
        <View key={l.key} style={{ borderWidth: 1, borderColor: theme.border, backgroundColor: theme.card, borderRadius: 10, padding: 10, marginBottom: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={l.outflow ? t.expense : t.income}
              onPress={() => update(l.key, { outflow: !l.outflow })}
              style={{ width: 34, height: 34, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: theme.chip }}
            >
              <Text style={{ color: l.outflow ? theme.negative : theme.positive, fontSize: 20, fontWeight: "700" }}>{l.outflow ? "−" : "+"}</Text>
            </Pressable>
            <Text style={{ fontSize: 18, color: theme.text }}>$</Text>
            <TextInput
              value={l.amountText}
              onChangeText={(v) => update(l.key, { amountText: v })}
              onBlur={() => update(l.key, { amountText: tidyAmountText(l.amountText) })}
              placeholder="0.00"
              placeholderTextColor={theme.muted}
              keyboardType="decimal-pad"
              accessibilityLabel={`${t.amount} ${i + 1}`}
              style={{ flex: 1, height: 38, fontSize: 18, color: theme.text, fontVariant: ["tabular-nums"] }}
            />
            {lines.length > 2 ? (
              <Pressable onPress={() => onChange(lines.filter((x) => x.key !== l.key))} hitSlop={8} accessibilityLabel={t.removeLine}>
                <Text style={{ color: theme.muted, fontSize: 20 }}>✕</Text>
              </Pressable>
            ) : null}
          </View>
          <Pressable onPress={() => setPickingFor(l.key)} style={{ paddingVertical: 8 }}>
            <Text style={{ color: l.choice ? theme.text : theme.muted, fontSize: 15 }} numberOfLines={1}>
              {l.choice ? (l.choice.type === "transfer" ? `[${l.choice.label}]` : l.choice.label) : t.uncategorized}
            </Text>
          </Pressable>
          <TextInput
            value={l.memo}
            onChangeText={(v) => update(l.key, { memo: v })}
            placeholder={t.memo}
            placeholderTextColor={theme.muted}
            style={{ height: 32, fontSize: 14, color: theme.text, borderTopWidth: 0.5, borderTopColor: theme.border }}
          />
        </View>
      ))}
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 2 }}>
        <Pressable onPress={() => onChange([...lines, newLine(outflowDefault)])} hitSlop={8}>
          <Text style={{ color: theme.brand, fontWeight: "600" }}>+ {t.addLine}</Text>
        </Pressable>
        <Pressable onPress={assignRemainder} disabled={!remainder} hitSlop={8}>
          <Text style={{ color: remainder ? theme.warning : theme.positive, fontWeight: "600" }}>
            {remainder ? `${t.remaining}: ${formatCents(remainder)}` : `✓ ${t.balanced}`}
          </Text>
        </Pressable>
      </View>

      <CategoryPicker
        visible={pickingFor != null}
        onClose={() => setPickingFor(null)}
        onPick={(c) => {
          if (pickingFor) update(pickingFor, { choice: c.type === "none" ? null : c });
          setPickingFor(null);
        }}
        categories={categories}
        accounts={accounts}
        excludeAccountId={accountId ?? undefined}
        kind={lines.find((l) => l.key === pickingFor)?.outflow === false ? "income" : "expense"}
        includeAccounts
      />
    </View>
  );
}
