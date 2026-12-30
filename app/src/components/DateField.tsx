import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { Platform, Pressable, Text, TextInput, useColorScheme, View } from "react-native";
import { useTheme } from "../lib/theme";

const toDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
};
export const toIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Date input: native picker on iOS/Android, a YYYY-MM-DD text box on web. */
export function DateField({ label, value, onChange }: { label: string; value: string; onChange: (iso: string) => void }) {
  const theme = useTheme();
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const box = { minHeight: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, borderColor: theme.border, backgroundColor: theme.card, justifyContent: "center" as const };
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={{ color: theme.muted, fontSize: 13, marginBottom: 4 }}>{label}</Text>
      {Platform.OS === "ios" ? (
        <View style={[box, { alignItems: "flex-start" }]}>
          <DateTimePicker value={toDate(value)} mode="date" display="compact" themeVariant={scheme} accentColor={theme.brand} onChange={(_, d) => d && onChange(toIso(d))} />
        </View>
      ) : Platform.OS === "android" ? (
        <Pressable
          style={box}
          onPress={() => DateTimePickerAndroid.open({ value: toDate(value), mode: "date", onChange: (e, d) => e.type === "set" && d && onChange(toIso(d)) })}
        >
          <Text style={{ color: theme.text, fontSize: 16 }}>{value}</Text>
        </Pressable>
      ) : (
        <TextInput value={value} onChangeText={onChange} placeholder="YYYY-MM-DD" accessibilityLabel={label} style={[box, { color: theme.text, fontSize: 16 }]} />
      )}
    </View>
  );
}
