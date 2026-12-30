import { useMemo, useState } from "react";
import { FlatList, Modal, Pressable, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { t } from "../lib/i18n";
import type { Account, Category } from "../lib/types";
import { useTheme } from "../lib/theme";

export type CategoryChoice = { type: "category"; id: number; label: string } | { type: "transfer"; accountId: number; label: string } | { type: "none"; label: string };

/** Full-screen searchable list of categories (and accounts, for transfers). */
export function CategoryPicker({
  visible,
  onClose,
  onPick,
  categories,
  accounts,
  excludeAccountId,
  kind,
  includeAccounts,
}: {
  visible: boolean;
  onClose: () => void;
  onPick: (c: CategoryChoice) => void;
  categories: Category[];
  accounts: Account[];
  excludeAccountId?: number;
  kind: "expense" | "income" | "transfer";
  /** Also list accounts (as transfers) after the categories, for split lines. */
  includeAccounts?: boolean;
}) {
  const theme = useTheme();
  const [q, setQ] = useState("");
  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const match = (s: string) => !needle || s.toLowerCase().includes(needle);
    if (kind === "transfer") {
      return accounts
        .filter((a) => a.id !== excludeAccountId && (a.active || needle) && match(a.name))
        .map((a): CategoryChoice => ({ type: "transfer", accountId: a.id, label: a.name }));
    }
    // Most-used first when not searching, alphabetical by path when searching.
    const cats = categories.filter((c) => c.type === kind && c.active && match(c.path));
    cats.sort((a, b) => (needle ? a.path.localeCompare(b.path) : b.usage_count - a.usage_count || a.path.localeCompare(b.path)));
    const transfers = includeAccounts
      ? accounts
          .filter((a) => a.id !== excludeAccountId && (a.active || needle) && match(a.name))
          .map((a): CategoryChoice => ({ type: "transfer", accountId: a.id, label: a.name }))
      : [];
    return [{ type: "none", label: t.uncategorized } as CategoryChoice, ...cats.map((c): CategoryChoice => ({ type: "category", id: c.id, label: c.path })), ...transfers];
  }, [q, kind, categories, accounts, excludeAccountId, includeAccounts]);

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
        <View style={{ flexDirection: "row", alignItems: "center", padding: 12, gap: 8 }}>
          <TextInput
            autoFocus
            value={q}
            onChangeText={setQ}
            placeholder={kind === "transfer" ? t.pickAccount : t.searchCategories}
            placeholderTextColor={theme.muted}
            autoCorrect={false}
            style={{ flex: 1, height: 42, borderRadius: 10, paddingHorizontal: 12, backgroundColor: theme.chip, color: theme.text, fontSize: 16 }}
          />
          <Pressable onPress={onClose} hitSlop={8}>
            <Text style={{ color: theme.brand, fontSize: 16 }}>{t.cancel}</Text>
          </Pressable>
        </View>
        <FlatList
          data={items}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(i) => (i.type === "category" ? `c${i.id}` : i.type === "transfer" ? `a${i.accountId}` : "none")}
          renderItem={({ item }) => {
            const parts = item.label.split(":");
            return (
              <Pressable
                onPress={() => {
                  onPick(item);
                  setQ("");
                }}
                style={({ pressed }) => ({ paddingHorizontal: 16, paddingVertical: 14, backgroundColor: pressed ? theme.chip : "transparent", borderBottomWidth: 0.5, borderBottomColor: theme.border })}
              >
                <Text style={{ color: item.type === "none" ? theme.muted : theme.text, fontSize: 16 }}>
                  {item.type === "transfer" && kind !== "transfer" ? <Text style={{ color: theme.muted }}>{t.transfer} › </Text> : null}
                  {parts.length > 1 ? <Text style={{ color: theme.muted }}>{parts.slice(0, -1).join(" › ")} › </Text> : null}
                  {parts[parts.length - 1]}
                </Text>
              </Pressable>
            );
          }}
        />
      </SafeAreaView>
    </Modal>
  );
}

export function AccountPicker({ visible, onClose, onPick, accounts }: { visible: boolean; onClose: () => void; onPick: (a: Account) => void; accounts: Account[] }) {
  const theme = useTheme();
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", padding: 16 }}>
          <Text style={{ color: theme.text, fontSize: 18, fontWeight: "600" }}>{t.pickAccount}</Text>
          <Pressable onPress={onClose} hitSlop={8}>
            <Text style={{ color: theme.brand, fontSize: 16 }}>{t.cancel}</Text>
          </Pressable>
        </View>
        <FlatList
          data={accounts.filter((a) => a.active)}
          keyExtractor={(a) => String(a.id)}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => onPick(item)}
              style={({ pressed }) => ({ paddingHorizontal: 16, paddingVertical: 14, backgroundColor: pressed ? theme.chip : "transparent", borderBottomWidth: 0.5, borderBottomColor: theme.border })}
            >
              <Text style={{ color: theme.text, fontSize: 16 }}>{item.name}</Text>
            </Pressable>
          )}
        />
      </SafeAreaView>
    </Modal>
  );
}

export interface Option {
  key: string;
  label: string;
  /** shown greyed before the label, e.g. the parent path */
  prefix?: string;
  muted?: boolean;
}

/** Searchable full-screen list of arbitrary options. */
export function OptionPicker({ visible, onClose, onPick, title, options }: { visible: boolean; onClose: () => void; onPick: (o: Option) => void; title: string; options: Option[] }) {
  const theme = useTheme();
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? options.filter((o) => `${o.prefix ?? ""} ${o.label}`.toLowerCase().includes(needle)) : options;
  }, [options, q]);
  const close = () => {
    setQ("");
    onClose();
  };
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 16, paddingTop: 16 }}>
          <Text style={{ color: theme.text, fontSize: 18, fontWeight: "600", flex: 1 }}>{title}</Text>
          <Pressable onPress={close} hitSlop={8}>
            <Text style={{ color: theme.brand, fontSize: 16 }}>{t.cancel}</Text>
          </Pressable>
        </View>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder={t.search}
          placeholderTextColor={theme.muted}
          autoCorrect={false}
          style={{ margin: 12, height: 42, borderRadius: 10, paddingHorizontal: 12, backgroundColor: theme.chip, color: theme.text, fontSize: 16 }}
        />
        <FlatList
          data={shown}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(o) => o.key}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => {
                setQ("");
                onPick(item);
              }}
              style={({ pressed }) => ({ paddingHorizontal: 16, paddingVertical: 14, backgroundColor: pressed ? theme.chip : "transparent", borderBottomWidth: 0.5, borderBottomColor: theme.border })}
            >
              <Text style={{ color: item.muted ? theme.muted : theme.text, fontSize: 16 }}>
                {item.prefix ? <Text style={{ color: theme.muted }}>{item.prefix} › </Text> : null}
                {item.label}
              </Text>
            </Pressable>
          )}
        />
      </SafeAreaView>
    </Modal>
  );
}
