import { Redirect } from "expo-router";
import { Tabs } from "expo-router/js-tabs";
import { Text, type ColorValue } from "react-native";
import { useApp } from "../../lib/app-context";
import { t } from "../../lib/i18n";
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
  if (!ready) return null;
  if (!config) return <Redirect href="/setup" />;
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: theme.brand,
        tabBarInactiveTintColor: theme.muted,
        tabBarStyle: { backgroundColor: theme.card, borderTopColor: theme.border },
        headerStyle: { backgroundColor: theme.bg },
        headerTitleStyle: { color: theme.text },
        headerShadowVisible: false,
        sceneStyle: { backgroundColor: theme.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t.accounts, tabBarIcon: icon("$") }} />
      <Tabs.Screen name="reports" options={{ title: t.reports, tabBarIcon: icon("▤") }} />
      <Tabs.Screen name="settings" options={{ title: t.settings, tabBarIcon: icon("⚙") }} />
    </Tabs>
  );
}
