import { router } from "expo-router";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useDesktop } from "../../lib/desktop";
import { REPORTS } from "../../lib/reports";
import { useTheme } from "../../lib/theme";

/** List of reports, like Quicken's Reports menu. Each opens its own screen. */
export default function Reports() {
  const theme = useTheme();
  const desktop = useDesktop();
  return (
    <ScrollView
      contentContainerStyle={
        desktop
          ? { padding: 20, gap: 16, flexDirection: "row", flexWrap: "wrap", width: "100%", maxWidth: 1280, alignSelf: "center" }
          : { padding: 12, gap: 10 }
      }
    >
      {REPORTS.map((r) => (
        <Pressable
          key={r.kind}
          accessibilityRole="button"
          onPress={() => router.push({ pathname: "/report/[kind]", params: { kind: r.kind } })}
          style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
            // Desktop: a grid of tiles, three across.
            width: desktop ? "31.9%" : undefined,
            minHeight: desktop ? 96 : undefined,
            flexDirection: "row",
            alignItems: "center",
            gap: 14,
            padding: 16,
            borderRadius: 14,
            backgroundColor: pressed || hovered ? theme.chip : theme.card,
            borderWidth: 0.5,
            borderColor: theme.border,
          })}
        >
          <View style={{ width: 40, height: 40, borderRadius: 10, backgroundColor: theme.chip, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ color: theme.brand, fontSize: 20 }}>{r.glyph}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{r.title}</Text>
            <Text style={{ color: theme.muted, fontSize: 13, marginTop: 2 }}>{r.desc}</Text>
          </View>
          <Text style={{ color: theme.muted, fontSize: 20 }}>›</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}
