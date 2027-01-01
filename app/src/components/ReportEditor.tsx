import { useMemo, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { DateField } from "./DateField";
import { OptionPicker } from "./pickers";
import { Button, Check, Field, PickerRow, Segmented } from "./ui";
import { useFetch } from "../lib/app-context";
import { qs } from "../lib/api";
import { useDesktop } from "../lib/desktop";
import { t } from "../lib/i18n";
import { iso } from "../lib/periods";
import { useTheme } from "../lib/theme";
import type {
  Account,
  Category,
  CustomReportDefinition,
  Payee,
  RangeDef,
  RangePreset,
} from "../lib/types";

export const PRESETS: RangePreset[] = [
  "this_month",
  "last_month",
  "this_quarter",
  "last_quarter",
  "ytd",
  "last_year",
  "last_12_months",
  "all",
  "custom",
];
export const presetLabel = (p: RangePreset) => t[`cr_p_${p}`];
export const rangeLabel = (r: RangeDef) =>
  r.preset === "custom" ? `${r.from} → ${r.to}` : presetLabel(r.preset);

export const NEW_REPORT: CustomReportDefinition = {
  kind: "summary",
  group_by: "category",
  interval: "month",
  range: { preset: "last_12_months" },
  exclude_accounts: [],
  include_hidden: false,
  categories: null,
  payees: null,
  sort: "name",
};

const UNCATEGORIZED = 0;

/** Builds or changes a report definition; "Show report" hands it back (with a name when one is asked for). */
export function ReportEditor({
  initial,
  name: initialName,
  askName,
  onDone,
  onClose,
}: {
  initial: CustomReportDefinition;
  name: string;
  askName: boolean;
  onDone: (def: CustomReportDefinition, name: string) => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const desktop = useDesktop();
  const [def, setDef] = useState<CustomReportDefinition>(initial);
  const [name, setName] = useState(initialName);
  const [pickRange, setPickRange] = useState<1 | 2 | null>(null);
  const set = (patch: Partial<CustomReportDefinition>) =>
    setDef((d) => ({ ...d, ...patch }));

  const accounts =
    useFetch<{ accounts: Account[] }>("/accounts").data?.accounts ?? [];
  const categories =
    useFetch<{ categories: Category[] }>("/categories").data?.categories ?? [];

  const setRange = (which: 1 | 2, preset: RangePreset) => {
    const today = iso(new Date());
    const current = which === 1 ? def.range : def.range2;
    const r: RangeDef =
      preset === "custom"
        ? {
            preset,
            from: current?.from ?? `${today.slice(0, 4)}-01-01`,
            to: current?.to ?? today,
          }
        : { preset };
    set(which === 1 ? { range: r } : { range2: r });
  };
  const setKind = (kind: CustomReportDefinition["kind"]) => {
    const patch: Partial<CustomReportDefinition> = { kind };
    if (kind === "comparison" && !def.range2)
      patch.range2 = { preset: "last_year" };
    if (
      kind !== "transactions" &&
      (def.sort === "date" || def.sort === "account")
    )
      patch.sort = "name";
    set(patch);
  };
  const valid =
    (!askName || name.trim()) && (def.kind !== "comparison" || def.range2);

  const rangeRow = (which: 1 | 2) => {
    const r = (which === 1 ? def.range : def.range2) ?? {
      preset: "all" as const,
    };
    return (
      <>
        <PickerRow
          label={which === 1 ? t.cr_dates : t.cr_dates2}
          value={presetLabel(r.preset)}
          onPress={() => setPickRange(which)}
        />
        {r.preset === "custom" ? (
          <View style={{ flexDirection: "row", gap: 12 }}>
            <View style={{ flex: 1 }}>
              <DateField
                label={t.cr_from}
                value={r.from!}
                onChange={(from) =>
                  set(
                    which === 1
                      ? { range: { ...r, from } }
                      : { range2: { ...r, from } },
                  )
                }
              />
            </View>
            <View style={{ flex: 1 }}>
              <DateField
                label={t.cr_to}
                value={r.to!}
                onChange={(to) =>
                  set(
                    which === 1
                      ? { range: { ...r, to } }
                      : { range2: { ...r, to } },
                  )
                }
              />
            </View>
          </View>
        ) : null}
      </>
    );
  };

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            padding: 16,
          }}
        >
          <Text style={{ color: theme.text, fontSize: 18, fontWeight: "600" }}>
            {askName ? t.cr_saveAs.replace("…", "") : t.cr_edit}
          </Text>
          <Pressable onPress={onClose} hitSlop={8}>
            <Text style={{ color: theme.brand, fontSize: 16 }}>{t.cancel}</Text>
          </Pressable>
        </View>
        <ScrollView
          contentContainerStyle={{
            padding: 16,
            paddingTop: 0,
            paddingBottom: 48,
            gap: 6,
            width: "100%",
            maxWidth: desktop ? 720 : undefined,
            alignSelf: "center",
          }}
          keyboardShouldPersistTaps="handled"
        >
          {askName ? (
            <Field
              label={t.cr_name}
              value={name}
              onChangeText={setName}
              autoFocus
            />
          ) : null}
          <Label text={t.cr_kind} />
          <Segmented
            value={def.kind}
            onChange={setKind}
            options={[
              { value: "summary", label: t.cr_summary },
              { value: "comparison", label: t.cr_comparison },
              { value: "transactions", label: t.cr_transactions },
            ]}
          />
          <Label text={def.kind === "transactions" ? t.cr_sort : t.cr_rows} />
          {def.kind === "transactions" ? (
            <Segmented
              value={def.sort === "name" ? def.group_by : def.sort}
              onChange={(v) =>
                v === "category" || v === "payee"
                  ? set({ group_by: v, sort: "name" })
                  : set({ sort: v as CustomReportDefinition["sort"] })
              }
              options={[
                { value: "category", label: t.cr_byCategory },
                { value: "payee", label: t.cr_byPayee },
                { value: "account", label: t.cr_sortAccount },
                { value: "date", label: t.cr_sortDate },
                { value: "amount", label: t.cr_sortAmount },
              ]}
            />
          ) : (
            <Segmented
              value={def.group_by}
              onChange={(group_by) => set({ group_by })}
              options={[
                { value: "category", label: t.cr_byCategory },
                { value: "payee", label: t.cr_byPayee },
              ]}
            />
          )}
          {def.kind === "summary" ? (
            <>
              <Label text={t.cr_columns} />
              <Segmented
                value={def.interval}
                onChange={(interval) => set({ interval })}
                options={[
                  { value: "none", label: t.cr_total },
                  { value: "month", label: t.cr_month },
                  { value: "quarter", label: t.cr_quarter },
                  { value: "year", label: t.cr_year },
                ]}
              />
            </>
          ) : null}
          {def.kind !== "transactions" ? (
            <>
              <Label text={t.cr_sort} />
              <Segmented
                value={def.sort === "amount" ? "amount" : "name"}
                onChange={(sort) => set({ sort })}
                options={[
                  { value: "name", label: t.cr_sortName },
                  { value: "amount", label: t.cr_sortAmount },
                ]}
              />
            </>
          ) : null}
          <View style={{ height: 10 }} />
          {rangeRow(1)}
          {def.kind === "comparison" ? rangeRow(2) : null}

          <AccountsFilter def={def} set={set} accounts={accounts} />
          <CategoriesFilter def={def} set={set} categories={categories} />
          <PayeesFilter def={def} set={set} />

          <Button
            title={askName ? t.cr_save : t.cr_show}
            disabled={!valid}
            onPress={() => onDone(def, name.trim())}
            style={{ marginTop: 20 }}
          />
        </ScrollView>
        <OptionPicker
          visible={pickRange != null}
          title={pickRange === 2 ? t.cr_dates2 : t.cr_dates}
          options={PRESETS.map((p) => ({ key: p, label: presetLabel(p) }))}
          onClose={() => setPickRange(null)}
          onPick={(o) => {
            setRange(pickRange ?? 1, o.key as RangePreset);
            setPickRange(null);
          }}
        />
      </SafeAreaView>
    </Modal>
  );
}

function Label({ text }: { text: string }) {
  const theme = useTheme();
  return (
    <Text
      style={{
        color: theme.muted,
        fontSize: 13,
        marginTop: 10,
        marginBottom: 2,
      }}
    >
      {text}
    </Text>
  );
}

type SetDef = (patch: Partial<CustomReportDefinition>) => void;

/** A collapsible filter block: its title, a summary of what's picked, and the list when opened. */
function FilterBlock({
  title,
  summary,
  children,
}: {
  title: string;
  summary: string;
  children: React.ReactNode;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View
      style={{
        marginTop: 12,
        borderRadius: 12,
        borderWidth: 0.5,
        borderColor: theme.border,
        backgroundColor: theme.card,
        overflow: "hidden",
      }}
    >
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          padding: 14,
        }}
      >
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>
          {title}
        </Text>
        <Text style={{ color: theme.muted, fontSize: 14 }}>
          {summary} {open ? "▴" : "▾"}
        </Text>
      </Pressable>
      {open ? (
        <View
          style={{
            borderTopWidth: 0.5,
            borderTopColor: theme.border,
            paddingBottom: 6,
          }}
        >
          {children}
        </View>
      ) : null}
    </View>
  );
}

function CheckRow({
  label,
  checked,
  onPress,
  indent = 0,
  muted,
}: {
  label: string;
  checked: boolean;
  onPress: () => void;
  indent?: number;
  muted?: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      style={({ hovered }: { hovered?: boolean }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingVertical: 8,
        paddingHorizontal: 14,
        paddingLeft: 14 + indent * 18,
        backgroundColor: hovered ? theme.chip : "transparent",
      })}
    >
      <Check checked={checked} />
      <Text
        style={{
          color: muted ? theme.muted : theme.text,
          fontSize: 15,
          flex: 1,
        }}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function AllNone({ onAll, onNone }: { onAll: () => void; onNone: () => void }) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        gap: 18,
        paddingHorizontal: 14,
        paddingVertical: 10,
      }}
    >
      <Text
        onPress={onAll}
        style={{ color: theme.brand, fontWeight: "600" }}
        accessibilityRole="button"
      >
        {t.cr_selectAll}
      </Text>
      <Text
        onPress={onNone}
        style={{ color: theme.brand, fontWeight: "600" }}
        accessibilityRole="button"
      >
        {t.cr_selectNone}
      </Text>
    </View>
  );
}

function AccountsFilter({
  def,
  set,
  accounts,
}: {
  def: CustomReportDefinition;
  set: SetDef;
  accounts: Account[];
}) {
  const theme = useTheme();
  const shown = accounts
    .filter((a) => a.active || def.include_hidden)
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
  const excluded = new Set(def.exclude_accounts);
  const counted = shown.filter((a) => !excluded.has(a.id)).length;
  const toggle = (id: number) =>
    set({
      exclude_accounts: excluded.has(id)
        ? def.exclude_accounts.filter((x) => x !== id)
        : [...def.exclude_accounts, id],
    });
  return (
    <FilterBlock
      title={t.cr_accounts}
      summary={
        counted === shown.length ? t.cr_all : t.cr_some(counted, shown.length)
      }
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 14,
          paddingTop: 8,
        }}
      >
        <Text style={{ color: theme.text, fontSize: 15 }}>
          {t.cr_includeHidden}
        </Text>
        <Switch
          value={def.include_hidden}
          onValueChange={(include_hidden) => set({ include_hidden })}
          trackColor={{ true: theme.brand }}
        />
      </View>
      <AllNone
        onAll={() => set({ exclude_accounts: [] })}
        onNone={() => set({ exclude_accounts: accounts.map((a) => a.id) })}
      />
      {shown.map((a) => (
        <CheckRow
          key={a.id}
          label={a.name}
          checked={!excluded.has(a.id)}
          onPress={() => toggle(a.id)}
          muted={!a.active}
        />
      ))}
    </FilterBlock>
  );
}

function CategoriesFilter({
  def,
  set,
  categories,
}: {
  def: CustomReportDefinition;
  set: SetDef;
  categories: Category[];
}) {
  // Transfer-type categories never count in these reports, so they aren't offered.
  const list = useMemo(
    () =>
      categories
        .filter((c) => c.type !== "transfer")
        .sort((a, b) => a.path.localeCompare(b.path, "es")),
    [categories],
  );
  const allIds = useMemo(
    () => [UNCATEGORIZED, ...list.map((c) => c.id)],
    [list],
  );
  const checked = useMemo(() => {
    const f = def.categories;
    if (!f) return new Set(allIds);
    const ids = new Set(f.ids);
    return new Set(
      allIds.filter((id) =>
        f.mode === "include" ? ids.has(id) : !ids.has(id),
      ),
    );
  }, [def.categories, allIds]);
  // Keep the shorter list: an exclude list also lets categories made later count.
  const store = (next: Set<number>) => {
    if (next.size === allIds.length) return set({ categories: null });
    const off = allIds.filter((id) => !next.has(id));
    set({
      categories:
        next.size <= off.length
          ? { mode: "include", ids: [...next] }
          : { mode: "exclude", ids: off },
    });
  };
  const toggle = (c: Category | null) => {
    const next = new Set(checked);
    // A category takes its subcategories with it.
    const ids = c
      ? list
          .filter((x) => x.id === c.id || x.path.startsWith(`${c.path}:`))
          .map((x) => x.id)
      : [UNCATEGORIZED];
    const on = !checked.has(c ? c.id : UNCATEGORIZED);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    store(next);
  };
  return (
    <FilterBlock
      title={t.cr_categories}
      summary={
        checked.size === allIds.length
          ? t.cr_all
          : t.cr_some(checked.size, allIds.length)
      }
    >
      <AllNone
        onAll={() => store(new Set(allIds))}
        onNone={() => store(new Set())}
      />
      <CheckRow
        label={t.cr_uncategorized}
        checked={checked.has(UNCATEGORIZED)}
        onPress={() => toggle(null)}
      />
      {list.map((c) => (
        <CheckRow
          key={c.id}
          label={c.name}
          indent={c.path.split(":").length - 1}
          checked={checked.has(c.id)}
          onPress={() => toggle(c)}
          muted={!c.active}
        />
      ))}
    </FilterBlock>
  );
}

function PayeesFilter({
  def,
  set,
}: {
  def: CustomReportDefinition;
  set: SetDef;
}) {
  const theme = useTheme();
  const [q, setQ] = useState("");
  const [names, setNames] = useState<Record<number, string>>({});
  const found =
    useFetch<{ payees: Payee[] }>(
      q.trim().length >= 2 ? `/payees${qs({ q: q.trim(), limit: 15 })}` : null,
    ).data?.payees ?? [];
  const picked = def.payees ?? [];
  // Names of payees picked before this editor opened.
  const known = useFetch<{ payees: Payee[] }>(
    picked.some((id) => !names[id]) ? `/payees${qs({ limit: 500 })}` : null,
  ).data?.payees;
  const nameOf = (id: number) =>
    names[id] ?? known?.find((p) => p.id === id)?.name ?? `#${id}`;
  const add = (p: Payee) => {
    setNames((n) => ({ ...n, [p.id]: p.name }));
    if (!picked.includes(p.id)) set({ payees: [...picked, p.id] });
    setQ("");
  };
  const remove = (id: number) => {
    const rest = picked.filter((x) => x !== id);
    set({ payees: rest.length ? rest : null });
  };
  return (
    <FilterBlock
      title={t.cr_payees}
      summary={picked.length ? String(picked.length) : t.cr_all}
    >
      <View
        style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, padding: 12 }}
      >
        {picked.map((id) => (
          <Pressable
            key={id}
            onPress={() => remove(id)}
            accessibilityRole="button"
            style={{
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 16,
              backgroundColor: theme.chip,
            }}
          >
            <Text style={{ color: theme.text }}>{nameOf(id)} ✕</Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        value={q}
        onChangeText={setQ}
        placeholder={t.cr_payeeSearch}
        placeholderTextColor={theme.muted}
        style={{
          marginHorizontal: 12,
          padding: 10,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: theme.border,
          color: theme.text,
        }}
      />
      {found
        .filter((p) => !picked.includes(p.id))
        .map((p) => (
          <CheckRow
            key={p.id}
            label={p.name}
            checked={false}
            onPress={() => add(p)}
          />
        ))}
    </FilterBlock>
  );
}
