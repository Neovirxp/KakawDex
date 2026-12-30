import { router, Stack } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, Pressable, Switch, Text, TextInput, View } from "react-native";
import { ErrorBox, Loading, Segmented } from "../../components/ui";
import { useFetch } from "../../lib/app-context";
import { t } from "../../lib/i18n";
import type { Category } from "../../lib/types";
import { useTheme } from "../../lib/theme";

type Kind = "expense" | "income";

/** Category tree for one type, indented by depth. */
export default function ManageCategories() {
  const theme = useTheme();
  const r = useFetch<{ categories: Category[] }>("/categories");
  const [kind, setKind] = useState<Kind>("expense");
  const [q, setQ] = useState("");
  const [showHidden, setShowHidden] = useState(false);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (r.data?.categories ?? []).filter((c) => c.type === kind && (showHidden || c.active) && (!needle || c.path.toLowerCase().includes(needle)));
  }, [r.data, kind, q, showHidden]);

  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  if (!r.data) return <Loading />;
  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          title: t.manageCategories,
          headerRight: () => (
            <Pressable onPress={() => router.push({ pathname: "/manage/category", params: { type: kind } })} hitSlop={10} accessibilityLabel={t.newCategory}>
              <Text style={{ color: theme.brand, fontSize: 26, lineHeight: 28 }}>+</Text>
            </Pressable>
          ),
        }}
      />
      <View style={{ padding: 12, gap: 10 }}>
        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            { value: "expense", label: t.expense },
            { value: "income", label: t.income },
          ]}
        />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder={t.search}
          placeholderTextColor={theme.muted}
          autoCorrect={false}
          style={{ height: 40, borderRadius: 10, paddingHorizontal: 12, backgroundColor: theme.chip, color: theme.text, fontSize: 16 }}
        />
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Text style={{ color: theme.text }}>{t.showHiddenCategories}</Text>
          <Switch value={showHidden} onValueChange={setShowHidden} trackColor={{ true: theme.brand }} />
        </View>
      </View>
      <FlatList
        data={rows}
        keyExtractor={(c) => String(c.id)}
        renderItem={({ item }) => {
          const depth = item.path.split(":").length - 1;
          return (
            <Pressable
              onPress={() => router.push({ pathname: "/manage/category", params: { id: String(item.id) } })}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                paddingVertical: 12,
                paddingRight: 16,
                paddingLeft: 16 + depth * 18,
                backgroundColor: pressed ? theme.chip : theme.card,
                borderBottomWidth: 0.5,
                borderBottomColor: theme.border,
              })}
            >
              <Text style={{ flex: 1, color: item.active ? theme.text : theme.muted, fontSize: 16, fontWeight: depth ? "400" : "600" }} numberOfLines={1}>
                {/* while searching, show the full path so matches deep in the tree make sense */}
                {q.trim() ? item.path.replace(/:/g, " › ") : item.name}
                {!item.active ? `  · ${t.hiddenLabel}` : ""}
              </Text>
              <Text style={{ color: theme.muted, fontSize: 12, fontVariant: ["tabular-nums"] }}>{item.usage_count || ""}</Text>
            </Pressable>
          );
        }}
      />
    </View>
  );
}
