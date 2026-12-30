import { CameraView, useCameraPermissions } from "expo-camera";
import { Redirect } from "expo-router";
import { useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { Button, Field } from "../components/ui";
import { useApp } from "../lib/app-context";
import { ApiError } from "../lib/api";
import { t } from "../lib/i18n";
import { useTheme } from "../lib/theme";

export default function Setup() {
  const { config, connect } = useApp();
  const theme = useTheme();
  // Served by the KakawDex server itself (desktop web), the API is this page's own address.
  const [url, setUrl] = useState(() => (Platform.OS === "web" && typeof window !== "undefined" && !/:(8081|19006)$/.test(window.location.host) ? window.location.origin : ""));
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const handled = useRef(false);

  if (config) return <Redirect href="/" />;

  async function tryConnect(u: string, tk: string) {
    setBusy(true);
    setError(null);
    try {
      await connect({ url: u, token: tk });
    } catch (e: any) {
      setError(e instanceof ApiError && e.status === 401 ? `${t.connectFailed}: token` : `${t.connectFailed}: ${e.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function startScan() {
    if (!permission?.granted) {
      const p = await requestPermission();
      if (!p.granted) return setError(t.cameraDenied);
    }
    handled.current = false;
    setScanning(true);
  }

  function onScanned(data: string) {
    if (handled.current && scanning) return;
    handled.current = true;
    setScanning(false);
    try {
      const p = JSON.parse(data);
      if (p?.kakawdex !== 1 || !p.url || !p.token) throw new Error();
      setUrl(p.url);
      setToken(p.token);
      tryConnect(p.url, p.token);
    } catch {
      setError(t.invalidQr);
    }
  }

  if (scanning) {
    return (
      <View style={{ flex: 1 }}>
        <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={(r) => onScanned(r.data)} />
        <View style={{ position: "absolute", bottom: 40, left: 24, right: 24 }}>
          <Button title={t.cancel} kind="secondary" onPress={() => setScanning(false)} />
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={{ padding: 24 }} keyboardShouldPersistTaps="handled">
        <Text style={{ fontSize: 34, fontWeight: "800", color: theme.brand, marginBottom: 4 }}>KakawDex</Text>
        <Text style={{ fontSize: 20, fontWeight: "600", color: theme.text, marginBottom: 8 }}>{t.setupTitle}</Text>
        <Text style={{ color: theme.muted, marginBottom: 24, lineHeight: 20 }}>{t.setupBody}</Text>

        {Platform.OS !== "web" ? <Button title={t.scanQr} onPress={startScan} style={{ marginBottom: 24 }} /> : null}

        <Field
          label={t.serverUrl}
          value={url}
          onChangeText={(text) => {
            // `npm run pair` also prints the QR's contents, so a computer can paste it here instead of scanning.
            if (text.trim().startsWith("{")) return onScanned(text.trim());
            setUrl(text);
          }}
          placeholder="http://100.x.y.z:4600" autoCapitalize="none" autoCorrect={false} keyboardType="url" />
        <Field label={t.token} value={token} onChangeText={setToken} autoCapitalize="none" autoCorrect={false} secureTextEntry />
        {error ? <Text style={{ color: theme.negative, marginBottom: 12 }}>{error}</Text> : null}
        <Button title={busy ? t.connecting : t.connect} kind="secondary" loading={busy} disabled={!url || !token} onPress={() => tryConnect(url, token)} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
