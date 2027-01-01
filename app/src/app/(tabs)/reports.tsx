import { router } from "expo-router";
import { Pressable, ScrollView, Text, View } from "react-native";
import { rangeLabel } from "../../components/ReportEditor";
import { useFetch } from "../../lib/app-context";
import { useDesktop } from "../../lib/desktop";
import { t } from "../../lib/i18n";
import { REPORTS } from "../../lib/reports";
import { useTheme } from "../../lib/theme";
import type { CustomReportDefinition, SavedReport } from "../../lib/types";

const KIND_GLYPH: Record<CustomReportDefinition["kind"], string> = {
  summary: "▦",
  comparison: "⇆",
  transactions: "☰",
};

/** The reports you saved (yours and the ones imported from Quicken), then the standard ones, like Quicken's Reports menu. */
export default function Reports() {
  const desktop = useDesktop();
  const saved =
    useFetch<{ reports: SavedReport[] }>("/saved-reports").data?.reports ?? [];
  const grid = desktop
    ? { gap: 16, flexDirection: "row" as const, flexWrap: "wrap" as const }
    : { gap: 10 };
  const describe = (d: CustomReportDefinition) =>
    [
      {
        summary: t.cr_summary,
        comparison: t.cr_comparison,
        transactions: t.cr_transactions,
      }[d.kind],
      d.kind === "transactions"
        ? null
        : d.group_by === "payee"
          ? t.cr_byPayee
          : t.cr_byCategory,
      rangeLabel(d.range),
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <ScrollView
      contentContainerStyle={
        desktop
          ? { padding: 20, width: "100%", maxWidth: 1280, alignSelf: "center" }
          : { padding: 12 }
      }
    >
      <Heading text={t.myReports} />
      <View style={grid}>
        {saved.map((r) => (
          <Tile
            key={r.id}
            glyph={KIND_GLYPH[r.definition.kind]}
            title={r.name}
            desc={describe(r.definition)}
            onPress={() =>
              router.push({
                pathname: "/report/custom",
                params: { id: String(r.id) },
              })
            }
          />
        ))}
        <Tile
          glyph="+"
          title={t.newReport}
          desc={t.newReportDesc}
          onPress={() => router.push("/report/custom")}
        />
      </View>
      <Heading text={t.standardReports} />
      <View style={grid}>
        {REPORTS.map((r) => (
          <Tile
            key={r.kind}
            glyph={r.glyph}
            title={r.title}
            desc={r.desc}
            onPress={() =>
              router.push({
                pathname: "/report/[kind]",
                params: { kind: r.kind },
              })
            }
          />
        ))}
      </View>
    </ScrollView>
  );
}

function Heading({ text }: { text: string }) {
  const theme = useTheme();
  return (
    <Text
      style={{
        color: theme.muted,
        fontSize: 13,
        fontWeight: "700",
        letterSpacing: 0.5,
        marginTop: 8,
        marginBottom: 10,
      }}
    >
      {text.toUpperCase()}
    </Text>
  );
}

function Tile({
  glyph,
  title,
  desc,
  onPress,
}: {
  glyph: string;
  title: string;
  desc: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  const desktop = useDesktop();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({
        pressed,
        hovered,
      }: {
        pressed: boolean;
        hovered?: boolean;
      }) => ({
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
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 10,
          backgroundColor: theme.chip,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ color: theme.brand, fontSize: 20 }}>{glyph}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text
          style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}
          numberOfLines={2}
        >
          {title}
        </Text>
        <Text
          style={{ color: theme.muted, fontSize: 13, marginTop: 2 }}
          numberOfLines={2}
        >
          {desc}
        </Text>
      </View>
      <Text style={{ color: theme.muted, fontSize: 20 }}>›</Text>
    </Pressable>
  );
}
