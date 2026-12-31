import { router, Stack } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, SectionList, Text, View } from "react-native";
import { FabButton } from "../../components/shared";
import { ErrorBox, Loading, Money } from "../../components/ui";
import { useApp, useFetch } from "../../lib/app-context";
import { useDesktop } from "../../lib/desktop";
import { confirm, notify } from "../../lib/confirm";
import { frequencyLabel, whenLabel } from "../../lib/frequency";
import { t } from "../../lib/i18n";
import type { Schedule } from "../../lib/types";
import { useTheme } from "../../lib/theme";

/** Recurring reminders, like Quicken's Bills & Income: the user enters or skips each occurrence. */
export default function Schedules() {
  const theme = useTheme();
  const { api, invalidate } = useApp();
  const r = useFetch<{ schedules: Schedule[] }>("/schedules");
  const [busy, setBusy] = useState<number | null>(null);
  const desktop = useDesktop();

  const sections = useMemo(() => {
    const all = r.data?.schedules ?? [];
    return [
      { key: "pending", title: t.sec_pending, data: all.filter((s) => s.status === "overdue" || s.status === "due") },
      { key: "soon", title: t.sec_soon, data: all.filter((s) => s.status === "upcoming" && s.days_until <= 30) },
      { key: "later", title: t.sec_later, data: all.filter((s) => s.status === "upcoming" && s.days_until > 30) },
      { key: "finished", title: t.sec_finished, data: all.filter((s) => s.status === "finished") },
    ].filter((s) => s.data.length);
  }, [r.data]);

  async function skip(s: Schedule) {
    if (!(await confirm(t.skip, t.skipConfirm(s.payee || s.memo || "—", s.next_date), t.skip, false))) return;
    setBusy(s.id);
    try {
      await api(`/schedules/${s.id}/skip`, { method: "POST" });
      invalidate();
    } catch (e) {
      notify(t.error, (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (r.error && !r.data) return <ErrorBox error={r.error} onRetry={r.reload} />;
  if (!r.data) return <Loading />;
  const edit = (s: Schedule) => router.push({ pathname: "/transaction/edit", params: { schedule_id: String(s.id), schedule_action: "edit" } });
  const enter = (s: Schedule) => router.push({ pathname: "/transaction/edit", params: { schedule_id: String(s.id), schedule_action: "enter" } });
  const fab = <FabButton label={t.newSchedule} onPress={() => router.push({ pathname: "/transaction/edit", params: { new_schedule: "1" } })} />;

  if (desktop) {
    const h = { color: theme.muted, fontSize: 12, fontWeight: "700" as const };
    return (
      <View style={{ flex: 1 }}>
        <Stack.Screen options={{ title: t.schedules }} />
        {fab}
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60, width: "100%", maxWidth: 1280, alignSelf: "center" }}>
          {sections.length === 0 ? (
            <Text style={{ color: theme.muted, textAlign: "center", margin: 32, lineHeight: 20 }}>{t.noSchedules}</Text>
          ) : (
            <View style={{ borderRadius: 14, backgroundColor: theme.card, borderWidth: 0.5, borderColor: theme.border, overflow: "hidden" }}>
              <View style={{ flexDirection: "row", gap: 14, paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 0.5, borderBottomColor: theme.border }}>
                <Text style={[h, { width: 170 }]}>{t.tableNext}</Text>
                <Text style={[h, { flex: 1.4 }]}>{t.tablePayee}</Text>
                <Text style={[h, { flex: 1 }]}>{t.tableAccount}</Text>
                <Text style={[h, { flex: 1.2 }]}>{t.tableCategory}</Text>
                <Text style={[h, { width: 150 }]}>{t.tableFrequency}</Text>
                <Text style={[h, { width: 120, textAlign: "right" }]}>{t.tableAmount}</Text>
                <View style={{ width: 170 }} />
              </View>
              {sections.map((sec) => (
                <View key={sec.key}>
                  <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "700", letterSpacing: 0.5, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: theme.chip }}>
                    {sec.title.toUpperCase()}
                  </Text>
                  {sec.data.map((item) => {
                    const late = item.status === "overdue";
                    const actionable = sec.key === "pending" || sec.key === "soon";
                    return (
                      <Pressable
                        key={item.id}
                        onPress={() => edit(item)}
                        style={({ hovered }: { hovered?: boolean }) => ({
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 14,
                          paddingHorizontal: 16,
                          paddingVertical: 9,
                          borderTopWidth: 0.5,
                          borderTopColor: theme.border,
                          backgroundColor: hovered ? theme.bg : "transparent",
                        })}
                      >
                        <View style={{ width: 170 }}>
                          <Text style={{ color: late ? theme.negative : theme.text, fontSize: 13, fontVariant: ["tabular-nums"] }}>{item.status === "finished" ? "—" : item.next_date}</Text>
                          {item.status !== "finished" ? <Text style={{ color: late ? theme.negative : theme.muted, fontSize: 11 }}>{whenLabel(item.days_until)}</Text> : null}
                        </View>
                        <Text style={{ color: item.status === "finished" ? theme.muted : theme.text, fontSize: 14, flex: 1.4 }} numberOfLines={1}>
                          {item.payee || item.memo || "—"}
                        </Text>
                        <Text style={{ color: theme.muted, fontSize: 13, flex: 1 }} numberOfLines={1}>{item.account_name}</Text>
                        <Text style={{ color: theme.muted, fontSize: 13, flex: 1.2 }} numberOfLines={1}>{item.category_label ?? t.uncategorized}</Text>
                        <Text style={{ color: theme.muted, fontSize: 13, width: 150 }} numberOfLines={1}>{frequencyLabel(item.frequency)}</Text>
                        <Money cents={item.amount} style={{ fontSize: 14, fontWeight: "600", width: 120, textAlign: "right" }} />
                        <View style={{ width: 170, flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
                          {actionable ? (
                            <>
                              <Pressable accessibilityRole="button" onPress={() => enter(item)} style={{ paddingHorizontal: 12, paddingVertical: 5, borderRadius: 7, backgroundColor: theme.brand }}>
                                <Text style={{ color: theme.brandText, fontSize: 13, fontWeight: "600" }}>{t.enter}</Text>
                              </Pressable>
                              <Pressable accessibilityRole="button" disabled={busy === item.id} onPress={() => skip(item)} style={{ paddingHorizontal: 12, paddingVertical: 5, borderRadius: 7, backgroundColor: theme.chip, opacity: busy === item.id ? 0.5 : 1 }}>
                                <Text style={{ color: theme.text, fontSize: 13 }}>{t.skip}</Text>
                              </Pressable>
                            </>
                          ) : null}
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: t.schedules }} />
      <SectionList
        sections={sections}
        keyExtractor={(s) => String(s.id)}
        stickySectionHeadersEnabled={false}
        refreshControl={<RefreshControl refreshing={r.loading} onRefresh={invalidate} tintColor={theme.brand} />}
        contentContainerStyle={{ paddingBottom: 120 }}
        ListEmptyComponent={<Text style={{ color: theme.muted, textAlign: "center", margin: 32, lineHeight: 20 }}>{t.noSchedules}</Text>}
        renderSectionHeader={({ section }) => (
          <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5, paddingHorizontal: 16, paddingTop: 20, paddingBottom: 6 }}>
            {section.title}
          </Text>
        )}
        renderItem={({ item, section }) => {
          const late = item.status === "overdue";
          const actionable = item.status !== "finished";
          return (
            <View style={{ marginHorizontal: 12, marginBottom: 8, borderRadius: 14, backgroundColor: theme.card, borderWidth: 0.5, borderColor: late ? theme.negative : theme.border }}>
              <Pressable
                onPress={() => edit(item)}
                style={({ pressed }) => ({ flexDirection: "row", padding: 14, opacity: pressed ? 0.6 : 1 })}
              >
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={{ color: actionable ? theme.text : theme.muted, fontSize: 16, fontWeight: "600" }} numberOfLines={1}>
                    {item.payee || item.memo || "—"}
                  </Text>
                  <Text style={{ color: theme.muted, fontSize: 12, marginTop: 2 }} numberOfLines={1}>
                    {item.account_name} · {item.category_label ?? t.uncategorized}
                  </Text>
                  <Text style={{ color: late ? theme.negative : theme.muted, fontSize: 12, marginTop: 2 }} numberOfLines={2}>
                    {actionable ? `${item.next_date} · ${whenLabel(item.days_until)} · ` : ""}
                    {frequencyLabel(item.frequency)}
                  </Text>
                </View>
                <Money cents={item.amount} style={{ fontSize: 16, fontWeight: "600" }} />
              </Pressable>
              {section.key === "pending" || section.key === "soon" ? (
                <View style={{ flexDirection: "row", borderTopWidth: 0.5, borderTopColor: theme.border }}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => enter(item)}
                    style={({ pressed }) => ({ flex: 1, padding: 11, alignItems: "center", opacity: pressed ? 0.6 : 1 })}
                  >
                    <Text style={{ color: theme.brand, fontWeight: "600" }}>{t.enter}</Text>
                  </Pressable>
                  <View style={{ width: 0.5, backgroundColor: theme.border }} />
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy === item.id}
                    onPress={() => skip(item)}
                    style={({ pressed }) => ({ flex: 1, padding: 11, alignItems: "center", opacity: pressed || busy === item.id ? 0.5 : 1 })}
                  >
                    <Text style={{ color: theme.muted }}>{t.skip}</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          );
        }}
      />
      {fab}
    </View>
  );
}
