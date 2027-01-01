import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useColorScheme, View } from "react-native";
import { Sidebar } from "../components/Sidebar";
import { useDesktop } from "../lib/desktop";
import { AppProvider, useApp } from "../lib/app-context";
import { LockProvider } from "../lib/lock";
import { t } from "../lib/i18n";
import { useTheme } from "../lib/theme";

function RootStack() {
  const theme = useTheme();
  const desktop = useDesktop();
  const { config } = useApp();
  // Desktop forms and lists read better at a comfortable width; the register uses the whole window.
  const narrow = desktop ? { contentStyle: { backgroundColor: theme.bg, width: "100%" as const, maxWidth: 900, alignSelf: "center" as const } } : {};
  // Single forms read best at about a sheet of paper's width.
  const form = desktop ? { contentStyle: { backgroundColor: theme.bg, width: "100%" as const, maxWidth: 680, alignSelf: "center" as const } } : {};
  const scheme = useColorScheme();
  // The navigation library has its own theme (headers, back button, modals); keep it in step with ours.
  const base = scheme === "dark" ? DarkTheme : DefaultTheme;
  const navTheme = {
    ...base,
    colors: { ...base.colors, primary: theme.brand, background: theme.bg, card: theme.bg, text: theme.text, border: theme.border },
  };
  return (
    <ThemeProvider value={navTheme}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <View style={{ flex: 1, flexDirection: "row", backgroundColor: theme.bg }}>
      {desktop && config ? <Sidebar /> : null}
      <View style={{ flex: 1 }}>
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: theme.bg },
          headerTintColor: theme.brand,
          headerTitleStyle: { color: theme.text },
          contentStyle: { backgroundColor: theme.bg },
          headerShadowVisible: false,
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false, title: t.accounts }} />
        <Stack.Screen name="setup" options={{ title: "KakawDex", headerBackVisible: false, gestureEnabled: false }} />
        <Stack.Screen name="account/[id]" options={{ title: "" }} />
        <Stack.Screen name="report/[kind]" options={{ title: t.reports }} />
        <Stack.Screen name="report/transactions" options={{ title: t.transactions }} />
        <Stack.Screen name="report/custom" options={{ title: t.reports }} />
        <Stack.Screen name="manage/accounts" options={{ ...narrow, title: t.manageAccounts }} />
        <Stack.Screen name="manage/account" options={{ ...form, title: t.editAccount }} />
        <Stack.Screen name="manage/categories" options={{ ...narrow, title: t.manageCategories }} />
        <Stack.Screen name="manage/category" options={{ ...form, title: t.editCategory }} />
        <Stack.Screen name="budget/[id]" options={{ title: "" }} />
        <Stack.Screen name="uncategorized" options={{ title: t.uncatTitle }} />
        <Stack.Screen name="transaction/edit" options={{ presentation: desktop ? "card" : "modal", title: t.newTransaction, ...form }} />
      </Stack>
      </View>
      </View>
    </ThemeProvider>
  );
}

export default function RootLayout() {
  return (
    <AppProvider>
      <LockProvider>
        <RootStack />
      </LockProvider>
    </AppProvider>
  );
}
