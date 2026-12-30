import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useColorScheme } from "react-native";
import { AppProvider } from "../lib/app-context";
import { LockProvider } from "../lib/lock";
import { t } from "../lib/i18n";
import { useTheme } from "../lib/theme";

function RootStack() {
  const theme = useTheme();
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
        <Stack.Screen name="manage/accounts" options={{ title: t.manageAccounts }} />
        <Stack.Screen name="manage/account" options={{ title: t.editAccount }} />
        <Stack.Screen name="manage/categories" options={{ title: t.manageCategories }} />
        <Stack.Screen name="manage/category" options={{ title: t.editCategory }} />
        <Stack.Screen name="transaction/edit" options={{ presentation: "modal", title: t.newTransaction }} />
      </Stack>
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
