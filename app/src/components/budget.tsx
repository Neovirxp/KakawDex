import { useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useApp } from "../lib/app-context";
import { confirm, notify } from "../lib/confirm";
import { t } from "../lib/i18n";
import { centsToInput, formatCents, parseAmount, tidyAmountText } from "../lib/money";
import { useTheme, type Theme } from "../lib/theme";
import { Button } from "./ui";

/** Round up to whole hundreds of pesos, for suggested amounts. */
const roundUp = (cents: number) => Math.ceil(cents / 10000) * 10000;

export type BudgetEditing = { category_id: number; category: string; budget?: number | null; avg_3m: number };

/** Progress bar. For spending: red over budget, amber ahead of the month's pace, green otherwise. */
export function Bar({ theme, actual, budget, pace, height = 6, income }: { theme: Theme; actual: number; budget: number; pace: number | null; height?: number; income?: boolean }) {
  const ratio = budget > 0 ? Math.max(0, actual / budget) : 0;
  const color = income ? theme.positive : ratio > 1 ? theme.negative : pace !== null && pace < 1 && ratio > pace + 0.1 ? theme.warning : theme.positive;
  return (
    <View style={{ height, borderRadius: height / 2, backgroundColor: theme.chip, overflow: "hidden" }}>
      <View style={{ width: `${Math.min(1, ratio) * 100}%`, height, borderRadius: height / 2, backgroundColor: color }} />
      {pace !== null && pace < 1 ? <View style={{ position: "absolute", left: `${pace * 100}%`, top: 0, bottom: 0, width: 2, backgroundColor: theme.text, opacity: 0.45 }} /> : null}
    </View>
  );
}

export function BudgetEditor({ editing, onClose }: { editing: BudgetEditing; onClose: () => void }) {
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
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}
