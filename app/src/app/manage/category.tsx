import { router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { ScrollView, Switch, Text, View } from "react-native";
import { OptionPicker, type Option } from "../../components/pickers";
import { Button, ErrorBox, Field, Loading, PickerRow } from "../../components/ui";
import { useApp, useFetch } from "../../lib/app-context";
import { confirm, notify } from "../../lib/confirm";
import { t } from "../../lib/i18n";
import type { Category } from "../../lib/types";
import { useTheme } from "../../lib/theme";

export default function CategoryScreen() {
  const { id, type } = useLocalSearchParams<{ id?: string; type?: "expense" | "income" }>();
  const r = useFetch<{ categories: Category[] }>("/categories");
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  if (!r.data) return <Loading />;
  const category = id ? r.data.categories.find((c) => c.id === Number(id)) : undefined;
  if (id && !category) return <ErrorBox error={new Error("Not found")} />;
  return <CategoryForm key={id ?? "new"} category={category} type={category?.type === "income" ? "income" : category ? "expense" : (type ?? "expense")} all={r.data.categories} />;
}

/** ids of a category and everything nested under it */
function subtree(all: Category[], id: number): Set<number> {
  const out = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const c of all) {
      if (c.parent_id != null && out.has(c.parent_id) && !out.has(c.id)) {
        out.add(c.id);
        grew = true;
      }
    }
  }
  return out;
}

const splitPath = (c: Category): Option => {
  const parts = c.path.split(":");
  return { key: String(c.id), label: parts[parts.length - 1], prefix: parts.length > 1 ? parts.slice(0, -1).join(" › ") : undefined, muted: !c.active };
};

function CategoryForm({ category, type, all }: { category?: Category; type: "expense" | "income"; all: Category[] }) {
  const theme = useTheme();
  const { api, invalidate } = useApp();
  const [name, setName] = useState(category?.name ?? "");
  const [parentId, setParentId] = useState<number | null>(category?.parent_id ?? null);
  const [active, setActive] = useState(category?.active ?? true);
  const [picker, setPicker] = useState<"parent" | "merge" | null>(null);
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);
  const nameError = name.trim() ? undefined : t.nameRequired;

  // A category can't go under itself or its own children, nor merge into them.
  const own = useMemo(() => (category ? subtree(all, category.id) : new Set<number>()), [all, category]);
  const candidates = useMemo(() => all.filter((c) => c.type === type && !own.has(c.id)), [all, type, own]);
  const parent = all.find((c) => c.id === parentId);
  const linesInTree = useMemo(() => all.filter((c) => own.has(c.id)).reduce((s, c) => s + c.usage_count, 0), [all, own]);

  async function save() {
    setTouched(true);
    if (nameError) return;
    setSaving(true);
    try {
      if (category) await api(`/categories/${category.id}`, { method: "PATCH", body: { name: name.trim(), parent_id: parentId, active } });
      else {
        const created = await api<Category>("/categories", { method: "POST", body: { name: name.trim(), type, parent_id: parentId } });
        if (!active) await api(`/categories/${created.id}`, { method: "PATCH", body: { active: false } });
      }
      invalidate();
      router.back();
    } catch (e) {
      notify(t.couldNotSave, (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function mergeInto(target: Category) {
    if (!category) return;
    if (!(await confirm(t.mergeTitle, t.mergeConfirm(category.path, target.path, linesInTree), t.mergeAction))) return;
    try {
      await api(`/categories/${category.id}/merge`, { method: "POST", body: { into_id: target.id } });
      invalidate();
      notify(t.mergeAction, t.merged(linesInTree, target.path));
      router.back();
    } catch (e) {
      notify(t.couldNotSave, (e as Error).message);
    }
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: category ? t.editCategory : t.newCategory }} />
      <Text style={{ color: theme.muted, marginBottom: 12 }}>
        {type === "income" ? t.income : t.expense}
        {category ? ` · ${t.usedIn(category.usage_count)}` : ""}
      </Text>
      <Field label={t.name} value={name} onChangeText={setName} autoFocus={!category} error={touched ? nameError : undefined} />
      <PickerRow label={t.parent} value={parent ? parent.path.replace(/:/g, " › ") : t.topLevel} onPress={() => setPicker("parent")} />
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 4 }}>
        <Text style={{ color: theme.text, fontSize: 16 }}>{t.hiddenLabel}</Text>
        <Switch value={!active} onValueChange={(v) => setActive(!v)} trackColor={{ true: theme.brand }} />
      </View>
      <Text style={{ color: theme.muted, fontSize: 12, marginTop: 6 }}>{t.hiddenCategoryHint}</Text>
      <Button title={t.save} onPress={save} disabled={saving} style={{ marginTop: 24 }} />
      {category ? <Button title={t.merge} kind="secondary" onPress={() => setPicker("merge")} style={{ marginTop: 12 }} /> : null}
      <OptionPicker
        visible={picker === "parent"}
        title={t.pickParent}
        options={[{ key: "top", label: t.topLevel, muted: true }, ...candidates.map(splitPath)]}
        onClose={() => setPicker(null)}
        onPick={(o) => {
          setParentId(o.key === "top" ? null : Number(o.key));
          setPicker(null);
        }}
      />
      <OptionPicker
        visible={picker === "merge"}
        title={t.mergeTitle}
        options={candidates.map(splitPath)}
        onClose={() => setPicker(null)}
        onPick={(o) => {
          setPicker(null);
          const target = all.find((c) => c.id === Number(o.key));
          if (target) void mergeInto(target);
        }}
      />
    </ScrollView>
  );
}
