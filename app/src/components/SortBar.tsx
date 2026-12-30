import { Pressable, ScrollView, Text } from "react-native";
import { t } from "../lib/i18n";
import { type TransactionSort } from "../lib/sort";
import { useTheme } from "../lib/theme";

export { sortRows, type TransactionSort } from "../lib/sort";

export const SORTS: { value: TransactionSort; label: string }[] = [
  { value: "date_desc", label: t.sortNewest },
  { value: "date_asc", label: t.sortOldest },
  { value: "amount_asc", label: t.sortBiggestOut },
  { value: "amount_desc", label: t.sortBiggestIn },
  { value: "payee_asc", label: t.sortPayee },
];

export function SortBar({ value, onChange }: { value: TransactionSort; onChange: (s: TransactionSort) => void }) {
  const theme = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 8 }} accessibilityLabel={t.sortBy}>
      {SORTS.map((s) => {
        const active = s.value === value;
        return (
          <Pressable
            key={s.value}
            onPress={() => onChange(s.value)}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, backgroundColor: active ? theme.brand : theme.chip }}
          >
            <Text style={{ color: active ? theme.brandText : theme.text, fontSize: 13, fontWeight: active ? "600" : "400" }}>{s.label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
