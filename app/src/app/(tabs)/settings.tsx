import Constants from "expo-constants";
import { Alert, ScrollView, Switch, Text, View } from "react-native";
import { PendingBanner } from "../../components/shared";
import { Button, Card } from "../../components/ui";
import { useApp } from "../../lib/app-context";
import { useLock } from "../../lib/lock";
import { t } from "../../lib/i18n";
import { useTheme } from "../../lib/theme";

export default function Settings() {
  const theme = useTheme();
  const { config, disconnect, queue, sync } = useApp();
  const lock = useLock();
  return (
    <ScrollView contentContainerStyle={{ padding: 12 }}>
      <PendingBanner />
      <Card style={{ marginTop: 12 }}>
        <Text style={{ color: theme.muted, fontSize: 13 }}>{t.server}</Text>
        <Text style={{ color: theme.text, fontSize: 16, marginTop: 2 }} selectable>
          {config?.url}
        </Text>
      </Card>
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
        onPress={() =>
          Alert.alert(t.disconnect, t.disconnectConfirm, [
            { text: t.cancel, style: "cancel" },
            { text: t.disconnect, style: "destructive", onPress: disconnect },
          ])
        }
      />
      <Text style={{ color: theme.muted, textAlign: "center", marginTop: 24, fontSize: 12 }}>
        KakawDex {t.version} {Constants.expoConfig?.version ?? ""} · GPL-3.0
      </Text>
    </ScrollView>
  );
}
