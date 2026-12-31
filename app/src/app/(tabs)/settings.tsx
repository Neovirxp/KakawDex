import Constants from "expo-constants";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, Switch, Text, View } from "react-native";
import { PendingBanner } from "../../components/shared";
import { Button, Card } from "../../components/ui";
import { useApp, useFetch } from "../../lib/app-context";
import { confirm, notify } from "../../lib/confirm";
import { useLock } from "../../lib/lock";
import { t } from "../../lib/i18n";
import { useTheme } from "../../lib/theme";

export default function Settings() {
  const theme = useTheme();
  const { config, disconnect, queue, sync } = useApp();
  const lock = useLock();
  return (
    <ScrollView contentContainerStyle={{ padding: 12, width: "100%", maxWidth: 760, alignSelf: "center" }}>
      <PendingBanner />
      <Card style={{ marginTop: 12 }}>
        <Text style={{ color: theme.muted, fontSize: 13 }}>{t.server}</Text>
        <Text style={{ color: theme.text, fontSize: 16, marginTop: 2 }} selectable>
          {config?.url}
        </Text>
      </Card>
      <Card style={{ marginTop: 12, padding: 0 }}>
        {(
          [
            ["/manage/accounts", t.manageAccounts],
            ["/manage/categories", t.manageCategories],
          ] as const
        ).map(([href, label], i) => (
          <Pressable
            key={href}
            accessibilityRole="button"
            onPress={() => router.push(href)}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", padding: 16, borderTopWidth: i ? 0.5 : 0, borderTopColor: theme.border, opacity: pressed ? 0.6 : 1 })}
          >
            <Text style={{ color: theme.text, fontSize: 16, flex: 1 }}>{label}</Text>
            <Text style={{ color: theme.muted, fontSize: 20 }}>›</Text>
          </Pressable>
        ))}
      </Card>
      <Text style={{ color: theme.muted, fontSize: 12, marginTop: 6, marginLeft: 4 }}>{t.manageHint}</Text>
      <BackupCard />
      {lock.available ? (
        <Card style={{ marginTop: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={{ color: theme.text, fontSize: 16, flex: 1, paddingRight: 12 }}>{t.lockApp}</Text>
            <Switch value={lock.enabled} onValueChange={lock.setEnabled} trackColor={{ true: theme.brand }} />
          </View>
          <Text style={{ color: theme.muted, fontSize: 12, marginTop: 6 }}>{t.lockHint}</Text>
        </Card>
      ) : null}
      {queue.length ? <Button title={t.syncNow} kind="secondary" onPress={sync} style={{ marginTop: 12 }} /> : null}
      <Button
        title={t.disconnect}
        kind="danger"
        style={{ marginTop: 12 }}
        onPress={async () => {
          if (await confirm(t.disconnect, t.disconnectConfirm, t.disconnect)) disconnect();
        }}
      />
      <Text style={{ color: theme.muted, textAlign: "center", marginTop: 24, fontSize: 12 }}>
        KakawDex {t.version} {Constants.expoConfig?.version ?? ""} · GPL-3.0
      </Text>
    </ScrollView>
  );
}

interface BackupStatus {
  enabled: boolean;
  folder: string | null;
  keep: number;
  count: number;
  last: { file: string; at: string; bytes: number } | null;
}

function BackupCard() {
  const theme = useTheme();
  const { api, invalidate } = useApp();
  const r = useFetch<BackupStatus>("/backup");
  const [busy, setBusy] = useState(false);
  if (!r.data) return null; // an older server without backups: show nothing
  const b = r.data;
  const when = b.last ? new Date(b.last.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : null;

  async function run() {
    setBusy(true);
    try {
      await api("/backup", { method: "POST" });
      invalidate();
      notify(t.backup, t.backupDone);
    } catch (e) {
      notify(t.backup, (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={{ marginTop: 12 }}>
      <Text style={{ color: theme.muted, fontSize: 13 }}>{t.backup}</Text>
      {!b.enabled ? (
        <Text style={{ color: theme.warning, marginTop: 4 }}>{t.backupOff}</Text>
      ) : (
        <>
          <Text style={{ color: theme.text, fontSize: 16, marginTop: 2 }}>{when ? t.backupLast(when) : t.backupNone}</Text>
          <Text style={{ color: theme.muted, fontSize: 12, marginTop: 2 }}>{t.backupDetail(b.count, b.folder ?? "", b.keep)}</Text>
          <Button title={t.backupNow} kind="secondary" onPress={run} disabled={busy} style={{ marginTop: 10 }} />
        </>
      )}
    </Card>
  );
}
