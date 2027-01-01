import * as DocumentPicker from "expo-document-picker";
import { useState } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { useApp, useFetch } from "../lib/app-context";
import { notify } from "../lib/confirm";
import { t } from "../lib/i18n";
import { formatCents } from "../lib/money";
import { useTheme } from "../lib/theme";
import type { Account, CategorySuggestion } from "../lib/types";
import { AccountPicker } from "./pickers";
import { Button, Card, Money, SectionTitle } from "./ui";

export interface StatementLine {
  date: string;
  posted: string;
  description: string;
  payee: string;
  amount: number;
  kind: "regular" | "installment" | "msi_purchase" | "cashback";
  installment: { n: number; of: number } | null;
  match: { id: number; date: string; payee: string | null; status: string } | null;
  elsewhere: { id: number; account_id: number; account: string; date: string; payee: string | null } | null;
  suggestion: CategorySuggestion | null;
}
/** The statement's cashback or points box, and where KakawDex would book what was earned. */
export interface StatementRewards {
  earned: number;
  expired: number;
  balance: number | null;
  /** Set for a points box (e.g. Citibanamex Premia); the amounts above are the points' value in pesos. */
  points?: { earned: number; expired: number; balance: number };
  /** A deposit of what was earned already entered by hand in the rewards account. */
  recorded?: { id: number; date: string } | null;
  account_id: number | null;
  account_name: string | null;
  category_id: number | null;
  client_id: string;
  booked: boolean;
}
export interface ParsedStatement {
  statement_date: string;
  period_start: string | null;
  ending_balance: number | null;
  totals: { charges: number | null; credits: number | null; matches: boolean | null };
  lines: StatementLine[];
  rewards: StatementRewards | null;
}

/** Lets the user choose a PDF and returns it ready to upload, or null if they cancelled. */
export async function pickStatementPdf(): Promise<Blob | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: "application/pdf", copyToCacheDirectory: true });
  if (res.canceled || !res.assets?.length) return null;
  const asset = res.assets[0];
  if (Platform.OS === "web" && asset.file) return asset.file;
  return await (await fetch(asset.uri)).blob();
}

/**
 * What the statement says next to what KakawDex has: lines already recorded get marked as cleared, the
 * ones that are missing can be added (cleared, uncategorized), and monthly installments are left out by default.
 */
export function StatementReview({
  accountId,
  flip,
  parsed,
  onCancel,
  onApplied,
}: {
  accountId: number;
  flip: boolean;
  parsed: ParsedStatement;
  onCancel: () => void;
  onApplied: () => void;
}) {
  const theme = useTheme();
  const { api, invalidate } = useApp();
  const indexed = parsed.lines.map((l, i) => ({ ...l, i }));
  const found = indexed.filter((l) => l.match);
  const missing = indexed.filter((l) => !l.match && (l.kind === "regular" || l.kind === "msi_purchase"));
  const installments = indexed.filter((l) => !l.match && l.kind === "installment");
  // Paid with the card's cashback: the pair nets to zero here, and the purchase usually lives in another account.
  const cashback = indexed.filter((l) => !l.match && l.kind === "cashback");
  const [add, setAdd] = useState<Set<number>>(() => new Set(missing.map((l) => l.i)));
  const [busy, setBusy] = useState(false);
  // First reconciliation ever: everything before the statement period was settled by earlier statements.
  const { data: before } = useFetch<{ last: unknown; items: { id: number; date: string; status: string }[] }>(
    parsed.period_start ? `/accounts/${accountId}/reconcile?through=${parsed.period_start}` : null,
  );
  const older =
    before && !before.last && parsed.period_start
      ? before.items.filter((x) => x.date < parsed.period_start! && x.status === "uncleared" && !found.some((l) => l.match!.id === x.id))
      : [];
  const [markOlder, setMarkOlder] = useState(true);
  const { data: accountsData } = useFetch<{ accounts: Account[] }>("/accounts");
  const rewards = parsed.rewards && !parsed.rewards.booked && parsed.rewards.earned > 0 ? parsed.rewards : null;
  const [rewardsTo, setRewardsTo] = useState<{ id: number; name: string } | null>(
    rewards?.account_id ? { id: rewards.account_id, name: rewards.account_name ?? "" } : null,
  );
  const [bookRewards, setBookRewards] = useState(!!rewards?.account_id && !rewards.recorded);
  const pts = rewards?.points;
  const [pickRewards, setPickRewards] = useState(false);
  const toMark = [
    ...found.filter((l) => l.match!.status === "uncleared").map((l) => l.match!.id),
    ...(markOlder ? older.map((x) => x.id) : []),
  ];
  const shown = (c: number) => (flip ? -c : c);

  const toggle = (i: number) =>
    setAdd((s) => {
      const n = new Set(s);
      if (n.has(i)) n.delete(i);
      else n.add(i);
      return n;
    });

  const confident = (l: StatementLine) => {
    const g = l.suggestion;
    if (!g || g.confidence !== "high") return {};
    return g.transfer_account_id ? { transfer_account_id: g.transfer_account_id } : { category_id: g.category_id };
  };

  async function apply() {
    setBusy(true);
    try {
      for (let k = 0; k < toMark.length; k += 5000) {
        await api(`/accounts/${accountId}/status`, { method: "POST", body: { ids: toMark.slice(k, k + 5000), status: "cleared" }, timeoutMs: 60_000 });
      }
      for (const l of indexed.filter((x) => add.has(x.i))) {
        await api("/transactions", {
          method: "POST",
          body: {
            account_id: accountId,
            date: l.date,
            // The bank's description is rarely the payee you'd pick; keep it as the memo and leave the payee to you.
            payee: null,
            memo: l.kind === "msi_purchase" && l.installment ? `${l.payee} · ${t.statementMsiPurchase(l.installment.of)}` : l.payee,
            status: "cleared",
            // The same statement imported twice adds nothing new.
            client_id: `stmt:${accountId}:${parsed.statement_date}:${l.i}`,
            // Only a clear suggestion is applied; the rest wait in "Uncategorized" for a look.
            splits: [{ amount: l.amount, ...confident(l) }],
          },
        });
      }
      if (rewards && bookRewards && rewardsTo) {
        const period = parsed.period_start ? `${parsed.period_start} – ${parsed.statement_date}` : parsed.statement_date;
        await api("/transactions", {
          method: "POST",
          body: {
            account_id: rewardsTo.id,
            date: parsed.statement_date,
            payee: null,
            memo: pts ? t.statementPointsMemo(pts.earned, period) : t.statementRewardsMemo(period),
            client_id: rewards.client_id,
            splits: [{ amount: rewards.earned, category_id: rewardsTo.id === rewards.account_id ? rewards.category_id : null }],
          },
        });
        if (rewards.expired > 0) {
          await api("/transactions", {
            method: "POST",
            body: {
              account_id: rewardsTo.id,
              date: parsed.statement_date,
              payee: null,
              memo: pts ? t.statementPointsExpiredMemo(pts.expired, period) : t.statementRewardsExpiredMemo(period),
              client_id: `${rewards.client_id}:expired`,
              splits: [{ amount: -rewards.expired }],
            },
          });
        }
        // Remember it for next month's statement.
        const card = accountsData?.accounts.find((a) => a.id === accountId);
        if (card && card.rewards_account_id !== rewardsTo.id) {
          await api(`/accounts/${accountId}`, { method: "PATCH", body: { rewards_account_id: rewardsTo.id } });
        }
      }
      invalidate();
      onApplied();
    } catch (e) {
      notify(t.statementFailed, (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const line = (l: (typeof indexed)[number], opts: { checkable: boolean }) => {
    const checked = add.has(l.i);
    const sub = l.match
      ? `${l.match.date} · ${l.match.payee ?? "—"}${l.match.status === "reconciled" ? ` · ${t.statementAlreadyReconciled}` : ""}`
      : l.elsewhere
        ? t.statementElsewhere(l.elsewhere.account, l.elsewhere.date)
      : l.kind === "msi_purchase" && l.installment
        ? t.statementMsiPurchase(l.installment.of)
        : l.kind === "installment" && l.installment
          ? `${l.installment.n}/${l.installment.of}`
          : l.suggestion?.confidence === "high"
            ? `${t.statementSuggested}: ${l.suggestion.label.split(":").join(" › ")}`
            : l.description !== l.payee
              ? l.description
              : null;
    return (
      <Pressable
        key={l.i}
        disabled={!opts.checkable}
        onPress={() => toggle(l.i)}
        accessibilityRole={opts.checkable ? "checkbox" : undefined}
        accessibilityState={opts.checkable ? { checked } : undefined}
        accessibilityLabel={`${l.date} ${l.payee} ${formatCents(l.amount)}`}
        style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, borderBottomWidth: 0.5, borderBottomColor: theme.border }}
      >
        {opts.checkable ? (
          <Check checked={checked} />
        ) : (
          <Text style={{ color: theme.positive, width: 20, textAlign: "center", fontWeight: "800" }}>✓</Text>
        )}
        <Text style={{ color: theme.muted, fontSize: 13, width: 84, fontVariant: ["tabular-nums"] }}>{l.date}</Text>
        <View style={{ flex: 1 }}>
          <Text style={{ color: theme.text, fontSize: 14 }} numberOfLines={1}>
            {l.payee}
          </Text>
          {sub ? (
            <Text style={{ color: theme.muted, fontSize: 12 }} numberOfLines={1}>
              {sub}
            </Text>
          ) : null}
        </View>
        <Money cents={l.amount} style={{ fontSize: 14, fontWeight: "600" }} />
      </Pressable>
    );
  };

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ padding: 16, maxWidth: 760, width: "100%", alignSelf: "center" }}>
        <Card style={{ flexDirection: "row", flexWrap: "wrap", gap: 16, marginBottom: 12 }}>
          <View style={{ flexGrow: 1 }}>
            <Text style={{ color: theme.muted, fontSize: 12 }}>{t.reconcileStatementDate}</Text>
            <Text style={{ color: theme.text, fontSize: 18, fontWeight: "800" }}>{parsed.statement_date}</Text>
          </View>
          {parsed.ending_balance != null ? (
            <View style={{ flexGrow: 1 }}>
              <Text style={{ color: theme.muted, fontSize: 12 }}>{flip ? t.reconcileEndingOwed : t.reconcileEndingBalance}</Text>
              <Money cents={shown(parsed.ending_balance)} colored={false} style={{ fontSize: 18, fontWeight: "800", color: theme.text }} />
            </View>
          ) : null}
        </Card>
        {parsed.totals.matches === false ? (
          <Text style={{ color: theme.warning, fontSize: 13, marginBottom: 12 }}>⚠ {t.statementTotalsOff}</Text>
        ) : null}

        {older.length ? (
          <Pressable
            onPress={() => setMarkOlder((v) => !v)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: markOlder }}
            style={{ flexDirection: "row", gap: 10, alignItems: "flex-start", marginBottom: 12 }}
          >
            <Check checked={markOlder} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: theme.text, fontSize: 14, fontWeight: "600" }}>{t.statementOlder(older.length, parsed.period_start!)}</Text>
              <Text style={{ color: theme.muted, fontSize: 12 }}>{t.statementOlderHint}</Text>
            </View>
          </Pressable>
        ) : null}
        {missing.length ? (
          <>
            <SectionTitle>{t.statementMissing(missing.length)}</SectionTitle>
            <Text style={{ color: theme.muted, fontSize: 12, marginBottom: 4 }}>{t.statementMissingHint}</Text>
            {missing.map((l) => line(l, { checkable: true }))}
          </>
        ) : null}
        {installments.length ? (
          <>
            <SectionTitle>{t.statementInstallments(installments.length)}</SectionTitle>
            <Text style={{ color: theme.muted, fontSize: 12, marginBottom: 4 }}>{t.statementInstallmentsHint}</Text>
            {installments.map((l) => line(l, { checkable: true }))}
          </>
        ) : null}
        {cashback.length ? (
          <>
            <SectionTitle>{t.statementCashback(cashback.length)}</SectionTitle>
            <Text style={{ color: theme.muted, fontSize: 12, marginBottom: 4 }}>{t.statementCashbackHint}</Text>
            {cashback.map((l) => line(l, { checkable: true }))}
          </>
        ) : null}
        {rewards ? (
          <>
            <SectionTitle>{pts ? t.statementPoints : t.statementRewards}</SectionTitle>
            <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start", paddingVertical: 8 }}>
              <Pressable
                onPress={() => (rewardsTo ? setBookRewards((v) => !v) : setPickRewards(true))}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: bookRewards && !!rewardsTo }}
                accessibilityLabel={(pts ? t.statementPointsBook(pts.earned, formatCents(rewards.earned)) : t.statementRewardsBook(formatCents(rewards.earned)))}
              >
                <Check checked={bookRewards && !!rewardsTo} />
              </Pressable>
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontSize: 14 }}>
                  {(pts ? t.statementPointsBook(pts.earned, formatCents(rewards.earned)) : t.statementRewardsBook(formatCents(rewards.earned)))}{" "}
                  <Text onPress={() => setPickRewards(true)} style={{ color: theme.brand, fontWeight: "700" }} accessibilityRole="button">
                    {rewardsTo ? rewardsTo.name : t.statementRewardsPick} ▾
                  </Text>
                </Text>
                <Text style={{ color: theme.muted, fontSize: 12 }}>
                  {rewards.recorded && rewardsTo?.id === rewards.account_id
                    ? `${t.statementRewardsRecorded(formatCents(rewards.earned), rewards.recorded.date)} `
                    : ""}
                  {rewards.expired > 0
                    ? `${pts ? t.statementPointsExpired(pts.expired, formatCents(rewards.expired)) : t.statementRewardsExpired(formatCents(rewards.expired))} `
                    : ""}
                  {rewards.balance != null
                    ? pts
                      ? t.statementPointsBalance(pts.balance, formatCents(rewards.balance))
                      : t.statementRewardsBalance(formatCents(rewards.balance))
                    : ""}
                </Text>
              </View>
            </View>
            <AccountPicker
              visible={pickRewards}
              onClose={() => setPickRewards(false)}
              accounts={(accountsData?.accounts ?? []).filter((a) => a.id !== accountId)}
              onPick={(a) => {
                setRewardsTo({ id: a.id, name: a.name });
                setBookRewards(true);
                setPickRewards(false);
              }}
            />
          </>
        ) : parsed.rewards?.booked ? (
          <Text style={{ color: theme.muted, fontSize: 12, marginVertical: 8 }}>✓ {t.statementRewardsBooked(parsed.rewards.account_name ?? "")}</Text>
        ) : null}
        {found.length ? (
          <>
            <SectionTitle>{t.statementFound(found.length)}</SectionTitle>
            {found.map((l) => line(l, { checkable: false }))}
          </>
        ) : null}
      </ScrollView>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, padding: 12, borderTopWidth: 0.5, borderTopColor: theme.border, backgroundColor: theme.card }}>
        <Button title={t.cancel} kind="secondary" onPress={onCancel} style={{ paddingHorizontal: 16 }} />
        <View style={{ flex: 1 }} />
        <Button title={t.statementApply(toMark.length, add.size)} loading={busy} onPress={apply} style={{ paddingHorizontal: 20 }} />
      </View>
    </View>
  );
}

function Check({ checked }: { checked: boolean }) {
  const theme = useTheme();
  return (
    <View
      style={{
        width: 20,
        height: 20,
        borderRadius: 5,
        borderWidth: 1.5,
        borderColor: checked ? theme.brand : theme.muted,
        backgroundColor: checked ? theme.brand : "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {checked ? <Text style={{ color: theme.brandText, fontSize: 13, fontWeight: "800", lineHeight: 15 }}>✓</Text> : null}
    </View>
  );
}
