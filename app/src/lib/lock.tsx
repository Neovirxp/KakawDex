import AsyncStorage from "@react-native-async-storage/async-storage";
import * as LocalAuthentication from "expo-local-authentication";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, Platform, Text, View } from "react-native";
import { Button } from "../components/ui";
import { t } from "./i18n";
import { useTheme } from "./theme";

const KEY = "kakawdex.lock.enabled";
/** Coming back after this long in the background asks again. */
const RELOCK_AFTER_MS = 60_000;

interface LockCtx {
  available: boolean;
  enabled: boolean;
  /** Turning it on requires a successful authentication first, so you can't lock yourself out. */
  setEnabled(on: boolean): Promise<void>;
}
const Ctx = createContext<LockCtx | null>(null);

export const useLock = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error("useLock outside LockProvider");
  return c;
};

async function authenticate() {
  const r = await LocalAuthentication.authenticateAsync({ promptMessage: t.unlockPrompt, cancelLabel: t.cancel });
  return r.success;
}

/** Hides the app behind Face ID / Touch ID / fingerprint (device passcode as fallback) when enabled. */
export function LockProvider({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const [loaded, setLoaded] = useState(false);
  const [available, setAvailable] = useState(false);
  const [enabled, setEnabledState] = useState(false);
  const [locked, setLocked] = useState(false);
  const backgroundedAt = useRef<number | null>(null);
  const prompting = useRef(false);

  const unlock = useCallback(async () => {
    if (prompting.current) return;
    prompting.current = true;
    try {
      if (await authenticate()) setLocked(false);
    } finally {
      prompting.current = false;
    }
  }, []);

  useEffect(() => {
    (async () => {
      const hw = Platform.OS !== "web" && (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
      const on = hw && (await AsyncStorage.getItem(KEY)) === "1";
      setAvailable(hw);
      setEnabledState(on);
      setLocked(on);
      setLoaded(true);
      if (on) unlock();
    })();
  }, [unlock]);

  useEffect(() => {
    if (!enabled) return;
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "background") backgroundedAt.current = Date.now();
      if (s === "active" && backgroundedAt.current && Date.now() - backgroundedAt.current > RELOCK_AFTER_MS) {
        backgroundedAt.current = null;
        setLocked(true);
        unlock();
      }
    });
    return () => sub.remove();
  }, [enabled, unlock]);

  const setEnabled = useCallback(async (on: boolean) => {
    if (on && !(await authenticate())) return;
    await AsyncStorage.setItem(KEY, on ? "1" : "0");
    setEnabledState(on);
  }, []);

  if (!loaded) return <View style={{ flex: 1, backgroundColor: theme.bg }} />;

  return (
    <Ctx.Provider value={{ available, enabled, setEnabled }}>
      {children}
      {locked ? (
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: theme.bg, alignItems: "center", justifyContent: "center", padding: 32 }}>
          <Text style={{ fontSize: 34, fontWeight: "800", color: theme.brand, marginBottom: 8 }}>KakawDex</Text>
          <Text style={{ color: theme.muted, marginBottom: 24 }}>{t.locked}</Text>
          <Button title={t.unlock} onPress={unlock} style={{ alignSelf: "stretch" }} />
        </View>
      ) : null}
    </Ctx.Provider>
  );
}
