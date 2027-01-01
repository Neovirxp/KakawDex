import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type TextStyle, type ViewStyle } from "react-native";
import { t } from "../lib/i18n";
import { formatCents } from "../lib/money";
import { amountColor, useTheme } from "../lib/theme";

export function Money({ cents, style, colored = true, sign }: { cents: number; style?: TextStyle; colored?: boolean; sign?: boolean }) {
  const theme = useTheme();
  return (
    <Text style={[{ color: colored ? amountColor(theme, cents) : theme.text, fontVariant: ["tabular-nums"] }, style]} numberOfLines={1}>
      {formatCents(cents, { sign })}
    </Text>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const theme = useTheme();
  return <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }, style]}>{children}</View>;
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.sectionTitle}>
      <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.5 }}>{children}</Text>
      {right}
    </View>
  );
}

export function Button({
  title,
  onPress,
  kind = "primary",
  disabled,
  loading,
  style,
}: {
  title: string;
  onPress: () => void;
  kind?: "primary" | "secondary" | "danger";
  disabled?: boolean;
  loading?: boolean;
  style?: ViewStyle;
}) {
  const theme = useTheme();
  const bg = kind === "primary" ? theme.brand : kind === "danger" ? "transparent" : theme.chip;
  const fg = kind === "primary" ? theme.brandText : kind === "danger" ? theme.negative : theme.text;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [styles.button, { backgroundColor: bg, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 }, style]}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontWeight: "600", fontSize: 16 }}>{title}</Text>}
    </Pressable>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const theme = useTheme();
  return (
    <View style={[styles.segmented, { backgroundColor: theme.chip }]}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(o.value)}
            style={[styles.segment, active && { backgroundColor: theme.card }]}
          >
            <Text style={{ color: active ? theme.text : theme.muted, fontWeight: active ? "600" : "400", fontSize: 14 }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({ label, error, ...props }: TextInputProps & { label: string; error?: string }) {
  const theme = useTheme();
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={{ color: theme.muted, fontSize: 13, marginBottom: 4 }}>{label}</Text>
      <TextInput
        placeholderTextColor={theme.muted}
        accessibilityLabel={label}
        {...props}
        style={[styles.input, { color: theme.text, borderColor: error ? theme.negative : theme.border, backgroundColor: theme.card }, props.style]}
      />
      {error ? <Text style={{ color: theme.negative, fontSize: 12, marginTop: 4 }}>{error}</Text> : null}
    </View>
  );
}

export function PickerRow({ label, value, placeholder, onPress, disabled }: { label: string; value?: string | null; placeholder?: string; onPress: () => void; disabled?: boolean }) {
  const theme = useTheme();
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={{ color: theme.muted, fontSize: 13, marginBottom: 4 }}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        disabled={disabled}
        style={[styles.input, { borderColor: theme.border, backgroundColor: theme.card, opacity: disabled ? 0.6 : 1, justifyContent: "center" }]}
      >
        <Text style={{ color: value ? theme.text : theme.muted, fontSize: 16 }} numberOfLines={1}>
          {value || placeholder || "—"}
        </Text>
      </Pressable>
    </View>
  );
}

export function ErrorBox({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  const theme = useTheme();
  return (
    <Card style={{ margin: 16, borderColor: theme.negative }}>
      <Text style={{ color: theme.negative, fontWeight: "600", marginBottom: 4 }}>{t.error}</Text>
      <Text style={{ color: theme.text, marginBottom: onRetry ? 12 : 0 }}>{error.message}</Text>
      {onRetry ? <Button title={t.retry} kind="secondary" onPress={onRetry} /> : null}
    </Card>
  );
}

export function Loading() {
  const theme = useTheme();
  return (
    <View style={{ padding: 32, alignItems: "center" }}>
      <ActivityIndicator color={theme.brand} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 14 },
  sectionTitle: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 16, paddingTop: 20, paddingBottom: 6 },
  button: { height: 48, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  segmented: { flexDirection: "row", borderRadius: 10, padding: 3 },
  segment: { flex: 1, alignItems: "center", paddingVertical: 7, borderRadius: 8 },
  input: { minHeight: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 16 },
});

/** A checkbox mark (the row around it handles the press). */
export function Check({ checked }: { checked: boolean }) {
  const theme = useTheme();
  return (
    <View
      style={{
        width: 20,
        height: 20,
        borderRadius: 5,
        borderWidth: 1.5,
        borderColor: checked ? theme.brand : theme.muted,
        backgroundColor: checked ? theme.brand : "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {checked ? <Text style={{ color: theme.brandText, fontSize: 13, fontWeight: "800", lineHeight: 15 }}>✓</Text> : null}
    </View>
  );
}
