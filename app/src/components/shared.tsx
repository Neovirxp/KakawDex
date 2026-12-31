import { Alert, Pressable, Text, View } from "react-native";
import { router, Stack } from "expo-router";
import { useDesktop } from "../lib/desktop";
import { useApp, useFetch } from "../lib/app-context";
import { t } from "../lib/i18n";
import { discard } from "../lib/queue";
import { useTheme } from "../lib/theme";
import type { Schedule } from "../lib/types";
import { Money } from "./ui";

/** Floating "+" on phones; on desktop, a labelled button in the screen's header instead. */
export function FabButton({ onPress, label }: { onPress: () => void; label?: string }) {
  const theme = useTheme();
  const desktop = useDesktop();
  if (desktop) {
    return (
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              onPress={onPress}
              style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
                marginRight: 16,
                paddingHorizontal: 14,
                paddingVertical: 7,
                borderRadius: 8,
                backgroundColor: theme.brand,
                opacity: pressed ? 0.8 : hovered ? 0.92 : 1,
              })}
            >
              <Text style={{ color: theme.brandText, fontWeight: "600" }}>+ {label ?? t.newTransaction}</Text>
            </Pressable>
          ),
        }}
      />
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? t.newTransaction}
      onPress={onPress}
      style={({ pressed }) => ({
        position: "absolute",
        right: 20,
        bottom: 24,
        width: 60,
        height: 60,
        borderRadius: 30,
        backgroundColor: theme.brand,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.85 : 1,
        shadowColor: "#000",
        shadowOpacity: 0.2,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 3 },
        elevation: 5,
      })}
    >
      <Text style={{ color: theme.brandText, fontSize: 32, lineHeight: 34, fontWeight: "400" }}>+</Text>
    </Pressable>
  );
}

/** Shows transactions saved offline that have not reached the server yet. */
export function PendingBanner() {
  const theme = useTheme();
  const { queue, sync, refreshQueue } = useApp();
  if (!queue.length) return null;
  const rejected = queue.filter((q) => q.error);
  return (
    <View style={{ margin: 12, marginBottom: 0, padding: 12, borderRadius: 12, backgroundColor: theme.chip }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ color: theme.warning, fontWeight: "600" }}>{t.pendingCount(queue.length)}</Text>
        <Pressable onPress={sync} hitSlop={8}>
          <Text style={{ color: theme.brand, fontWeight: "600" }}>{t.syncNow}</Text>
        </Pressable>
      </View>
      {rejected.map((q) => (
        <View key={q.client_id} style={{ marginTop: 8 }}>
          <Text style={{ color: theme.text }}>
            {q.input.date} · {q.input.payee || "—"} · <Money cents={q.input.splits.reduce((s, x) => s + x.amount, 0)} />
          </Text>
          <Text style={{ color: theme.negative, fontSize: 12 }}>
            {t.syncFailed}: {q.error}
          </Text>
          <Pressable
            onPress={() =>
              Alert.alert(t.discard, undefined, [
                { text: t.cancel, style: "cancel" },
                { text: t.discard, style: "destructive", onPress: async () => (await discard(q.client_id), refreshQueue()) },
              ])
            }
          >
            <Text style={{ color: theme.negative, fontWeight: "600", marginTop: 4 }}>{t.discard}</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

export const STATUS_MARK: Record<string, string> = { uncleared: "", cleared: "c", reconciled: "R" };

/** Banner on the home screen when recurring reminders are due; opens the Recurring tab. */
export function RemindersBanner() {
  const theme = useTheme();
  const r = useFetch<{ schedules: Schedule[] }>("/schedules");
  const pending = r.data?.schedules.filter((s) => s.status === "overdue" || s.status === "due").length ?? 0;
  if (!pending) return null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push("/schedules")}
      style={({ pressed }) => ({ marginHorizontal: 12, marginTop: 10, padding: 12, borderRadius: 12, backgroundColor: theme.chip, flexDirection: "row", alignItems: "center", opacity: pressed ? 0.6 : 1 })}
    >
      <Text style={{ color: theme.text, flex: 1 }}>↻ {t.pendingReminders(pending)}</Text>
      <Text style={{ color: theme.brand, fontSize: 18 }}>›</Text>
    </Pressable>
  );
}

/** Banner on the home screen when transactions are waiting for a category; opens the review screen. */
export function UncategorizedBanner() {
  const theme = useTheme();
  const r = useFetch<{ count: number }>("/transactions/uncategorized/count");
  const n = r.data?.count ?? 0;
  if (!n) return null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push("/uncategorized")}
      style={({ pressed }) => ({ marginHorizontal: 12, marginTop: 10, padding: 12, borderRadius: 12, backgroundColor: theme.chip, flexDirection: "row", alignItems: "center", opacity: pressed ? 0.6 : 1 })}
    >
      <Text style={{ color: theme.text, flex: 1 }}>? {t.uncatBanner(n)}</Text>
      <Text style={{ color: theme.brand, fontSize: 18 }}>›</Text>
    </Pressable>
  );
}
