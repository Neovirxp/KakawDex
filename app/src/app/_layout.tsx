import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useColorScheme } from "react-native";
import { AppProvider } from "../lib/app-context";
import { t } from "../lib/i18n";
import { useTheme } from "../lib/theme";

function RootStack() {
  const theme = useTheme();
  const scheme = useColorScheme();
  return (
    <>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: theme.bg },
          headerTintColor: theme.brand,
          headerTitleStyle: { color: theme.text },
          contentStyle: { backgroundColor: theme.bg },
          headerShadowVisible: false,
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="setup" options={{ title: "KakawDex", headerBackVisible: false, gestureEnabled: false }} />
        <Stack.Screen name="account/[id]" options={{ title: "" }} />
        <Stack.Screen name="transaction/edit" options={{ presentation: "modal", title: t.newTransaction }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <AppProvider>
      <RootStack />
    </AppProvider>
  );
}
