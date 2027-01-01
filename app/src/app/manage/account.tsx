import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ScrollView, Switch, Text, View } from "react-native";
import { DateField } from "../../components/DateField";
import { AccountPicker, OptionPicker } from "../../components/pickers";
import { Button, ErrorBox, Field, Loading, PickerRow } from "../../components/ui";
import { ApiError } from "../../lib/api";
import { useApp, useFetch } from "../../lib/app-context";
import { confirm, notify } from "../../lib/confirm";
import { t } from "../../lib/i18n";
import { KIND_OPTIONS, kindLabel } from "../../lib/kinds";
import { parseAmount, tidyAmountText } from "../../lib/money";
import { iso } from "../../lib/periods";
import type { Account, AccountKind } from "../../lib/types";
import { useTheme } from "../../lib/theme";

export default function AccountScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const r = useFetch<{ accounts: Account[] }>("/accounts");
  if (!id) return <AccountForm />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  if (!r.data) return <Loading />;
  const account = r.data.accounts.find((a) => a.id === Number(id));
  return account ? <AccountForm account={account} accounts={r.data.accounts} key={account.id} /> : <ErrorBox error={new Error("Not found")} />;
}

function AccountForm({ account, accounts = [] }: { account?: Account; accounts?: Account[] }) {
  const theme = useTheme();
  const { api, invalidate } = useApp();
  const [name, setName] = useState(account?.name ?? "");
  const [kind, setKind] = useState<AccountKind>(account?.kind ?? "bank");
  const [active, setActive] = useState(account?.active ?? true);
  const [notes, setNotes] = useState(account?.notes ?? "");
  const [opening, setOpening] = useState("");
  const [openingDate, setOpeningDate] = useState(iso(new Date()));
  const [picking, setPicking] = useState(false);
  const [rewardsId, setRewardsId] = useState<number | null>(account?.rewards_account_id ?? null);
  const [pickingRewards, setPickingRewards] = useState(false);
  const rewardsName = accounts.find((a) => a.id === rewardsId)?.name;
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);
  const nameError = name.trim() ? undefined : t.nameRequired;
  const openingCents = opening.trim() ? parseAmount(opening) : 0;

  async function save() {
    setTouched(true);
    if (nameError || openingCents == null) return;
    setSaving(true);
    try {
      if (account) {
        await api(`/accounts/${account.id}`, {
          method: "PATCH",
          body: {
            name: name.trim(),
            kind,
            active,
            notes: notes.trim() || null,
            ...(rewardsId !== account.rewards_account_id ? { rewards_account_id: rewardsId } : {}),
          },
        });
      } else {
        // Debts open with what you owe, so a positive amount typed for a card or loan is stored negative.
        const owed = kind === "credit" || kind === "liability";
        await api("/accounts", {
          method: "POST",
          body: { name: name.trim(), kind, active, notes: notes.trim() || null, opening_balance: owed ? -Math.abs(openingCents) : openingCents, opening_date: openingDate },
        });
      }
      invalidate();
      router.back();
    } catch (e) {
      notify(t.couldNotSave, (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!account) return;
    if (account.transaction_count > 0) return notify(t.deleteAccount, t.accountInUse);
    if (!(await confirm(t.deleteAccount, t.deleteAccountConfirm, t.delete))) return;
    try {
      await api(`/accounts/${account.id}`, { method: "DELETE" });
      invalidate();
      router.back();
    } catch (e) {
      notify(t.deleteAccount, e instanceof ApiError && e.status === 409 ? t.accountInUse : (e as Error).message);
    }
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: account ? t.editAccount : t.newAccount }} />
      <Field label={t.name} value={name} onChangeText={setName} autoFocus={!account} error={touched ? nameError : undefined} />
      <PickerRow label={t.kind} value={kindLabel(kind)} onPress={() => setPicking(true)} />
      {!account ? (
        <>
          <Field
            label={t.openingBalance}
            value={opening}
            onChangeText={setOpening}
            onBlur={() => setOpening(tidyAmountText(opening))}
            placeholder="0.00"
            keyboardType="decimal-pad"
            error={touched && openingCents == null ? t.invalidAmount : undefined}
          />
          <DateField label={t.openingDate} value={openingDate} onChange={setOpeningDate} />
        </>
      ) : null}
      {account && kind === "credit" ? (
        <>
          <PickerRow label={t.rewardsAccount} value={rewardsName ?? t.rewardsNone} onPress={() => setPickingRewards(true)} />
          <Text style={{ color: theme.muted, fontSize: 12, marginTop: -4, marginBottom: 12 }}>
            {t.rewardsAccountHint}
            {rewardsId != null ? (
              <Text onPress={() => setRewardsId(null)} style={{ color: theme.brand, fontWeight: "600" }} accessibilityRole="button">
                {"  "}
                {t.rewardsClear}
              </Text>
            ) : null}
          </Text>
          <AccountPicker
            visible={pickingRewards}
            onClose={() => setPickingRewards(false)}
            accounts={accounts.filter((a) => a.id !== account.id)}
            onPick={(a) => {
              setRewardsId(a.id);
              setPickingRewards(false);
            }}
          />
        </>
      ) : null}
      <Field label={t.notes} value={notes} onChangeText={setNotes} multiline />
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 4 }}>
        <Text style={{ color: theme.text, fontSize: 16 }}>{t.hiddenLabel}</Text>
        <Switch value={!active} onValueChange={(v) => setActive(!v)} trackColor={{ true: theme.brand }} />
      </View>
      <Text style={{ color: theme.muted, fontSize: 12, marginTop: 6 }}>{t.hiddenAccountHint}</Text>
      <Button title={t.save} onPress={save} disabled={saving} style={{ marginTop: 24 }} />
      {account ? <Button title={t.deleteAccount} kind="danger" onPress={remove} style={{ marginTop: 12 }} /> : null}
      <OptionPicker
        visible={picking}
        title={t.pickKind}
        options={KIND_OPTIONS.map((k) => ({ key: k.value, label: k.label }))}
        onClose={() => setPicking(false)}
        onPick={(o) => {
          setKind(o.key as AccountKind);
          setPicking(false);
        }}
      />
    </ScrollView>
  );
}
