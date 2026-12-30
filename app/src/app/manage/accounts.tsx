import { router, Stack } from "expo-router";
import { useState } from "react";
import { Pressable, SectionList, Text, View } from "react-native";
import { ErrorBox, Loading } from "../../components/ui";
import { useApp, useFetch } from "../../lib/app-context";
import { notify } from "../../lib/confirm";
import { t } from "../../lib/i18n";
import { GROUPS, useAccountGroups } from "../../lib/account-groups";
import type { Account } from "../../lib/types";
import { useTheme } from "../../lib/theme";

/** Every account (hidden ones included), grouped by type, with reordering inside each group. */
export default function ManageAccounts() {
  const theme = useTheme();
  const { api, invalidate } = useApp();
  const r = useFetch<{ accounts: Account[] }>("/accounts");
  const [busy, setBusy] = useState(false);
  const groups = useAccountGroups();

  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  if (!r.data) return <Loading />;
  const sections = groups.order
    .map((key) => ({
      key,
      title: GROUPS.find((g) => g.key === key)!.title,
      // Same order as the server (active first, then sort_order, then name).
      data: r.data!.accounts.filter((a) => a.kind === key),
    }))
    .filter((s) => s.data.length);
  const present = sections.map((s) => s.key);

  async function move(group: Account[], index: number, delta: -1 | 1) {
    const j = index + delta;
    if (busy || j < 0 || j >= group.length) return;
    const next = [...group];
    [next[index], next[j]] = [next[j], next[index]];
    setBusy(true);
    try {
      // Renumber the whole group so the order is explicit from now on; only send what changed.
      await Promise.all(
        next.map((a, i) =>
          a.sort_order === (i + 1) * 10
            ? null
            : api(`/accounts/${a.id}`, {
                method: "PATCH",
                body: { sort_order: (i + 1) * 10 },
              }),
        ),
      );
      invalidate();
    } catch (e) {
      notify(t.couldNotSave, (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: t.arrangeAccounts,
          headerRight: () => (
            <Pressable
              onPress={() => router.push("/manage/account")}
              hitSlop={10}
              accessibilityLabel={t.newAccount}
            >
              <Text
                style={{ color: theme.brand, fontSize: 26, lineHeight: 28 }}
              >
                +
              </Text>
            </Pressable>
          ),
        }}
      />
      <SectionList
        sections={sections}
        keyExtractor={(a) => String(a.id)}
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) => {
          const i = present.indexOf(section.key);
          return (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                paddingLeft: 16,
                paddingTop: 18,
                paddingBottom: 6,
              }}
            >
              <Text
                style={{
                  flex: 1,
                  color: theme.muted,
                  fontSize: 13,
                  fontWeight: "700",
                  textTransform: "uppercase",
                }}
              >
                {section.title}
              </Text>
              <Pressable
                onPress={() => groups.move(section.key, -1, present)}
                disabled={i === 0}
                hitSlop={6}
                accessibilityLabel={`${t.moveGroupUp}: ${section.title}`}
                style={{ padding: 8, opacity: i === 0 ? 0.25 : 1 }}
              >
                <View
                  style={{
                    backgroundColor: theme.chip,
                    borderRadius: 8,
                    paddingHorizontal: 9,
                    paddingVertical: 3,
                  }}
                >
                  <Text style={{ color: theme.brand, fontSize: 12 }}>▲</Text>
                </View>
              </Pressable>
              <Pressable
                onPress={() => groups.move(section.key, 1, present)}
                disabled={i === present.length - 1}
                hitSlop={6}
                accessibilityLabel={`${t.moveGroupDown}: ${section.title}`}
                style={{
                  padding: 8,
                  paddingRight: 16,
                  opacity: i === present.length - 1 ? 0.25 : 1,
                }}
              >
                <View
                  style={{
                    backgroundColor: theme.chip,
                    borderRadius: 8,
                    paddingHorizontal: 9,
                    paddingVertical: 3,
                  }}
                >
                  <Text style={{ color: theme.brand, fontSize: 12 }}>▼</Text>
                </View>
              </Pressable>
            </View>
          );
        }}
        renderItem={({ item, index, section }) => (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              backgroundColor: theme.card,
              borderBottomWidth: 0.5,
              borderBottomColor: theme.border,
            }}
          >
            <Pressable
              onPress={() =>
                router.push({
                  pathname: "/manage/account",
                  params: { id: String(item.id) },
                })
              }
              style={({ pressed }) => ({
                flex: 1,
                paddingHorizontal: 16,
                paddingVertical: 13,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <Text
                style={{
                  color: item.active ? theme.text : theme.muted,
                  fontSize: 16,
                }}
              >
                {item.name}
              </Text>
              {!item.active ? (
                <Text
                  style={{ color: theme.muted, fontSize: 12, marginTop: 2 }}
                >
                  {t.hiddenLabel}
                </Text>
              ) : null}
            </Pressable>
            <Pressable
              onPress={() => move(section.data, index, -1)}
              disabled={index === 0 || busy}
              hitSlop={6}
              accessibilityLabel={t.moveUp}
              style={{ padding: 10, opacity: index === 0 ? 0.25 : 1 }}
            >
              <Text style={{ color: theme.brand, fontSize: 18 }}>↑</Text>
            </Pressable>
            <Pressable
              onPress={() => move(section.data, index, 1)}
              disabled={index === section.data.length - 1 || busy}
              hitSlop={6}
              accessibilityLabel={t.moveDown}
              style={{
                padding: 10,
                paddingRight: 16,
                opacity: index === section.data.length - 1 ? 0.25 : 1,
              }}
            >
              <Text style={{ color: theme.brand, fontSize: 18 }}>↓</Text>
            </Pressable>
          </View>
        )}
      />
    </>
  );
}
