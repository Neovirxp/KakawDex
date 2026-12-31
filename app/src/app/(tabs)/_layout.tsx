import { Redirect } from "expo-router";
import { Tabs } from "expo-router/js-tabs";
import { Text, type ColorValue } from "react-native";
import { useApp, useFetch } from "../../lib/app-context";
import type { Schedule } from "../../lib/types";
import { t } from "../../lib/i18n";
import { useDesktop } from "../../lib/desktop";
import { useTheme } from "../../lib/theme";

// Plain-text glyphs keep the app free of icon-font dependencies.
function icon(glyph: string) {
  return function TabIcon({ color, size }: { color: ColorValue; size: number }) {
    return <Text style={{ color, fontSize: size - 4, fontWeight: "700" }}>{glyph}</Text>;
  };
}

export default function TabsLayout() {
  const { ready, config } = useApp();
  const theme = useTheme();
  const desktop = useDesktop();
  const schedules = useFetch<{ schedules: Schedule[] }>(config ? "/schedules" : null);
  const pending = schedules.data?.schedules.filter((s) => s.status === "overdue" || s.status === "due").length ?? 0;
  if (!ready) return null;
  if (!config) return <Redirect href="/setup" />;
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: theme.brand,
        tabBarInactiveTintColor: theme.muted,
        // On desktop the sidebar is the navigation.
        tabBarStyle: desktop ? { display: "none" } : { backgroundColor: theme.card, borderTopColor: theme.border },
        headerStyle: { backgroundColor: theme.bg },
        headerTitleStyle: { color: theme.text },
        headerShadowVisible: false,
        // Each screen lays itself out for the width it gets (tables on desktop, narrow forms where they read better).
        sceneStyle: { backgroundColor: theme.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t.budget, tabBarIcon: icon("◔") }} />
      <Tabs.Screen name="accounts" options={{ title: t.accounts, tabBarIcon: icon("$") }} />
      <Tabs.Screen name="schedules" options={{ title: t.schedules, tabBarIcon: icon("↻"), tabBarBadge: pending || undefined, tabBarBadgeStyle: { backgroundColor: theme.negative } }} />
      <Tabs.Screen name="reports" options={{ title: t.reports, tabBarIcon: icon("▤") }} />
      <Tabs.Screen name="settings" options={{ title: t.settings, tabBarIcon: icon("⚙") }} />
    </Tabs>
  );
}
