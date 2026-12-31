import * as Crypto from "expo-crypto";
import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { Pressable, Text, TextInput, View, type TextStyle } from "react-native";
import { qs } from "../lib/api";
import { useApp } from "../lib/app-context";
import { confirm, notify } from "../lib/confirm";
import { t } from "../lib/i18n";
import { centsToInput, parseAmount } from "../lib/money";
import { useTheme } from "../lib/theme";
import type { Account, Category, Payee, Transaction, TransactionInput } from "../lib/types";
import { COLS, cell } from "./RegisterTable";
import { STATUS_MARK } from "./shared";

type Choice = { type: "category"; id: number; label: string } | { type: "transfer"; accountId: number; label: string };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Date().toISOString().slice(0, 10);
const shiftDay = (iso: string, days: number) => {
  if (!ISO.test(iso)) return iso;
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
/** Quicken writes a transfer's category as the other account in brackets. */
const transferLabel = (name: string) => `[${name}]`;

/**
 * One register row in edit mode (desktop), after Quicken: type straight into the columns, Enter saves,
 * Esc cancels. `tx` null is the blank row for a new transaction. Payee and category complete as you type.
 */
export function RegisterEditRow({
  accountId,
  tx,
  categories,
  accounts,
  onDone,
  onMore,
}: {
  accountId: number;
  tx: Transaction | null;
  categories: Category[];
  accounts: Account[];
  /** saved: true after a save or delete; the caller reloads and decides what to edit next. */
  onDone: (saved: boolean) => void;
  /** Opens the full editor (splits, delete, schedules). */
  onMore: () => void;
}) {
  const theme = useTheme();
  const { api, invalidate } = useApp();
  const multi = (tx?.splits.length ?? 0) > 1;
  const choiceOf = (t0: Transaction | null): Choice | null => {
    const s = t0 && t0.splits.length === 1 ? t0.splits[0] : null;
    if (!s) return null;
    if (s.transfer_account_id) {
      const a = accounts.find((x) => x.id === s.transfer_account_id);
      return { type: "transfer", accountId: s.transfer_account_id, label: transferLabel(a?.name ?? s.transfer_account_name ?? "?") };
    }
    if (s.category_id) {
      const c = categories.find((x) => x.id === s.category_id);
      return { type: "category", id: s.category_id, label: c?.path ?? s.category ?? "?" };
    }
    return null;
  };
  const [date, setDate] = useState(tx?.date ?? today());
  const [num, setNum] = useState(tx?.check_number ?? "");
  const [payee, setPayee] = useState(tx?.payee ?? "");
  const [choice, setChoice] = useState<Choice | null>(() => choiceOf(tx));
  const [catText, setCatText] = useState(() => choiceOf(tx)?.label ?? "");
  const [memo, setMemo] = useState(tx?.memo ?? "");
  const [payment, setPayment] = useState(tx && tx.amount < 0 ? centsToInput(tx.amount) : "");
  const [deposit, setDeposit] = useState(tx && tx.amount > 0 ? centsToInput(tx.amount) : "");
  const [focus, setFocus] = useState<"payee" | "category" | null>(null);
  const [highlight, setHighlight] = useState(0);
  const [payeeHits, setPayeeHits] = useState<Payee[]>([]);
  const [saving, setSaving] = useState(false);
  // Where the payee and category boxes start, so their suggestions sit right under them.
  const [x, setX] = useState<{ payee: number; category: number }>({ payee: 0, category: 0 });
  const payeeRef = useRef<ComponentRef<typeof TextInput>>(null);
  const dateRef = useRef<ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    // The blank row waits for a click; an existing row is being edited because it was clicked.
    (tx ? payeeRef : dateRef).current?.focus();
  }, [tx]);

  const payeeQuery = focus === "payee" ? payee.trim() : "";
  useEffect(() => {
    if (!payeeQuery) return;
    const h = setTimeout(() => {
      api<{ payees: Payee[] }>(`/payees${qs({ q: payeeQuery, limit: 8 })}`)
        .then((r) => setPayeeHits(r.payees))
        .catch(() => setPayeeHits([]));
    }, 150);
    return () => clearTimeout(h);
  }, [payeeQuery, api]);

  const options = useMemo((): Choice[] => {
    const all: Choice[] = [
      ...categories.filter((c) => c.active && c.type !== "transfer").map((c): Choice => ({ type: "category", id: c.id, label: c.path })),
      ...accounts.filter((a) => a.active && a.id !== accountId).map((a): Choice => ({ type: "transfer", accountId: a.id, label: transferLabel(a.name) })),
    ];
    return all;
  }, [categories, accounts, accountId]);
  const catNeedle = catText.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const catHits = useMemo(() => {
    if (focus !== "category") return [];
    const scored = options
      .map((o) => {
        const l = o.label.toLowerCase().replace(/^\[|\]$/g, "");
        const i = catNeedle ? l.indexOf(catNeedle) : 0;
        // Exact name first ("Nu" before "Nu Cajita"), then names that start with it, then the rest.
        return { o, i, rank: l === catNeedle ? 0 : i === 0 ? 1 : 2 };
      })
      .filter((x) => x.i >= 0)
      .sort((a, b) => a.rank - b.rank || a.o.label.localeCompare(b.o.label));
    return scored.slice(0, 10).map((x) => x.o);
  }, [options, catNeedle, focus]);
  const payeeList = payeeQuery ? payeeHits.filter((p) => p.name.toLowerCase() !== payeeQuery.toLowerCase() || payeeHits.length > 1) : [];
  const list: { key: string; label: string; sub?: string; pick: () => void }[] =
    focus === "payee"
      ? payeeList.map((p) => ({ key: `p${p.id}`, label: p.name, sub: p.last_category ?? undefined, pick: () => pickPayee(p) }))
      : focus === "category"
        ? catHits.map((o) => ({ key: o.type === "category" ? `c${o.id}` : `a${o.accountId}`, label: o.label, pick: () => pickChoice(o) }))
        : [];
  const hi = Math.min(highlight, Math.max(list.length - 1, 0));

  function pickPayee(p: Payee) {
    setPayee(p.name);
    setPayeeHits([]);
    setFocus(null);
    if (multi) return;
    // Memorized payee: last time's category and amount, when nothing was typed yet.
    if (!choice) {
      const a = p.last_transfer_account_id ? accounts.find((x) => x.id === p.last_transfer_account_id) : undefined;
      const c = !a && p.last_category_id ? categories.find((x) => x.id === p.last_category_id) : undefined;
      const next: Choice | null = a
        ? { type: "transfer", accountId: a.id, label: transferLabel(a.name) }
        : c && c.type !== "transfer"
          ? { type: "category", id: c.id, label: c.path }
          : null;
      if (next) {
        setChoice(next);
        setCatText(next.label);
      }
    }
    if (!payment && !deposit && p.last_amount) {
      if (p.last_amount < 0) setPayment(centsToInput(p.last_amount));
      else setDeposit(centsToInput(p.last_amount));
    }
  }

  function pickChoice(o: Choice) {
    setChoice(o);
    setCatText(o.label);
    setFocus(null);
  }

  /** What the category box means: the picked option, an exact typed match, nothing, or an error. */
  function resolveChoice(): Choice | null | "invalid" {
    const text = catText.trim();
    if (!text) return null;
    if (choice && choice.label === text) return choice;
    const exact = options.find((o) => o.label.toLowerCase() === text.toLowerCase());
    if (exact) return exact;
    // An account typed without Quicken's brackets is still a transfer, unless a category has that name.
    const bare = text.replace(/^\[|\]$/g, "").toLowerCase();
    return (
      options.find((o) => o.type === "category" && o.label.toLowerCase() === bare) ??
      options.find((o) => o.type === "transfer" && o.label.toLowerCase() === `[${bare}]`) ??
      "invalid"
    );
  }

  async function save() {
    if (saving) return;
    if (!ISO.test(date)) return notify(t.error, t.inlineBadDate);
    const resolved = multi ? null : resolveChoice();
    if (resolved === "invalid") return notify(t.error, t.inlineBadCategory(catText.trim()));
    const pay = parseAmount(payment);
    const dep = parseAmount(deposit);
    if (!multi && pay != null && dep != null && pay !== 0 && dep !== 0) return notify(t.error, t.inlineBothAmounts);
    const amount = multi ? tx!.amount : dep ? dep : -(pay ?? 0);
    if (!multi && amount === 0 && !tx) return notify(t.error, t.inlineNoAmount);
    if (tx && tx.status === "reconciled" && amount !== tx.amount) {
      const ok = await confirm(t.inlineReconciledTitle, t.inlineReconciledBody, t.save, false);
      if (!ok) return;
    }
    const splits: TransactionInput["splits"] = multi
      ? tx!.splits.map((s) => ({ amount: s.amount, category_id: s.transfer_account_id ? null : s.category_id, transfer_account_id: s.transfer_account_id, memo: s.memo }))
      : [
          {
            amount,
            category_id: resolved?.type === "category" ? resolved.id : null,
            transfer_account_id: resolved?.type === "transfer" ? resolved.accountId : null,
            memo: null,
          },
        ];
    const body: TransactionInput = {
      account_id: accountId,
      date,
      payee: payee.trim() || null,
      memo: memo.trim() || null,
      check_number: num.trim() || null,
      status: tx?.status ?? "uncleared",
      splits,
    };
    setSaving(true);
    try {
      if (tx) await api(`/transactions/${tx.id}`, { method: "PUT", body });
      else await api("/transactions", { method: "POST", body: { ...body, client_id: Crypto.randomUUID() } });
      invalidate();
      onDone(true);
    } catch (e) {
      notify(t.error, (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  /** Keys shared by every box: Enter saves (or picks the highlighted suggestion), Esc cancels. */
  const keys = (field?: "payee" | "category" | "date") => (e: any) => {
    const key = e.nativeEvent?.key ?? e.key;
    if (field === "date" && (key === "+" || key === "=" || key === "-")) {
      e.preventDefault?.();
      setDate((d) => shiftDay(d, key === "-" ? -1 : 1));
      return;
    }
    if ((field === "payee" || field === "category") && list.length && focus === field) {
      if (key === "ArrowDown") {
        e.preventDefault?.();
        setHighlight((h) => Math.min(h + 1, list.length - 1));
        return;
      }
      if (key === "ArrowUp") {
        e.preventDefault?.();
        setHighlight((h) => Math.max(h - 1, 0));
        return;
      }
      if (key === "Enter" || key === "Tab") {
        if (key === "Enter") e.preventDefault?.();
        list[hi].pick();
        return;
      }
    }
    if (key === "Enter") {
      e.preventDefault?.();
      save();
    } else if (key === "Escape") {
      e.preventDefault?.();
      onDone(false);
    }
  };

  const input = (style: object): TextStyle[] => [
    cell,
    style as TextStyle,
    {
      color: theme.text,
      backgroundColor: theme.card,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: 4,
      height: 28,
      marginHorizontal: 2,
      paddingHorizontal: 6,
      outlineColor: theme.brand,
    } as TextStyle,
  ];

  return (
    <View
      style={{ backgroundColor: theme.chip, borderBottomWidth: 1, borderBottomColor: theme.brand, borderTopWidth: 1, borderTopColor: theme.brand }}
      accessibilityLabel={tx ? t.inlineEditing : t.newTransaction}
    >
      <View style={{ flexDirection: "row", alignItems: "center", minHeight: 36 }}>
        <Text style={[cell, COLS.status, { color: theme.muted, textAlign: "center", fontWeight: "700" }]}>{tx ? STATUS_MARK[tx.status] || "·" : "·"}</Text>
        <TextInput
          ref={dateRef}
          value={date}
          onChangeText={setDate}
          onKeyPress={keys("date")}
          placeholder="YYYY-MM-DD"
          placeholderTextColor={theme.muted}
          accessibilityLabel={t.date}
          style={input(COLS.date)}
        />
        <TextInput value={num} onChangeText={setNum} onKeyPress={keys()} accessibilityLabel={t.colNum} style={input(COLS.num)} />
        <TextInput
          ref={payeeRef}
          value={payee}
          onChangeText={(v) => {
            setPayee(v);
            setHighlight(0);
          }}
          onFocus={() => setFocus("payee")}
          onLayout={(e) => {
            const left = e.nativeEvent.layout.x;
            setX((v) => ({ ...v, payee: left }));
          }}
          onKeyPress={keys("payee")}
          placeholder={t.payee}
          placeholderTextColor={theme.muted}
          accessibilityLabel={t.payee}
          style={input(COLS.payee)}
        />
        {multi ? (
          <Text style={[cell, COLS.category, { color: theme.muted }]} numberOfLines={1}>
            {t.inlineSplit(tx!.splits.length)}
          </Text>
        ) : (
          <TextInput
            value={catText}
            onChangeText={(v) => {
              setCatText(v);
              setHighlight(0);
              if (choice && v !== choice.label) setChoice(null);
            }}
            onFocus={() => setFocus("category")}
            onLayout={(e) => {
              const left = e.nativeEvent.layout.x;
              setX((v) => ({ ...v, category: left }));
            }}
            onKeyPress={keys("category")}
            placeholder={t.category}
            placeholderTextColor={theme.muted}
            accessibilityLabel={t.category}
            style={input(COLS.category)}
          />
        )}
        <TextInput
          value={memo}
          onChangeText={setMemo}
          onFocus={() => setFocus(null)}
          onKeyPress={keys()}
          placeholder={t.memo}
          placeholderTextColor={theme.muted}
          accessibilityLabel={t.memo}
          style={input(COLS.memo)}
        />
        <TextInput
          value={payment}
          onChangeText={(v) => {
            setPayment(v);
            if (v.trim()) setDeposit("");
          }}
          onFocus={() => setFocus(null)}
          onKeyPress={keys()}
          editable={!multi}
          inputMode="decimal"
          accessibilityLabel={t.colPayment}
          style={[...input(COLS.payment), { textAlign: "right", opacity: multi ? 0.5 : 1 }]}
        />
        <TextInput
          value={deposit}
          onChangeText={(v) => {
            setDeposit(v);
            if (v.trim()) setPayment("");
          }}
          onFocus={() => setFocus(null)}
          onKeyPress={keys()}
          editable={!multi}
          inputMode="decimal"
          accessibilityLabel={t.colDeposit}
          style={[...input(COLS.deposit), { textAlign: "right", opacity: multi ? 0.5 : 1 }]}
        />
        <View style={[COLS.balance, { flexDirection: "row", justifyContent: "flex-end", gap: 6, paddingHorizontal: 6 }]}>
          <ActionButton label={t.save} primary onPress={save} disabled={saving} />
        </View>
      </View>
      {list.length ? (
        <View style={{ marginLeft: focus === "category" ? x.category : x.payee, paddingBottom: 6 }}>
          <View style={{ backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border, borderRadius: 6, maxWidth: 520 }}>
            {list.map((o, i) => (
              <Pressable
                key={o.key}
                onPress={o.pick}
                style={({ hovered }: { hovered?: boolean }) => ({
                  flexDirection: "row",
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  backgroundColor: i === hi ? theme.chip : hovered ? theme.bg : "transparent",
                })}
              >
                <Text style={{ color: theme.text, fontSize: 13, flex: 1 }} numberOfLines={1}>
                  {o.label}
                </Text>
                {o.sub ? (
                  <Text style={{ color: theme.muted, fontSize: 12 }} numberOfLines={1}>
                    {o.sub}
                  </Text>
                ) : null}
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: COLS.status.width + 8, paddingBottom: 6 }}>
        <Text style={{ color: theme.muted, fontSize: 11, flex: 1 }}>{t.inlineHint}</Text>
        <ActionButton label={t.inlineMore} onPress={onMore} />
        <ActionButton label={t.cancel} onPress={() => onDone(false)} />
      </View>
    </View>
  );
}

function ActionButton({ label, onPress, primary, disabled }: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={{
        paddingHorizontal: 12,
        height: 26,
        borderRadius: 6,
        justifyContent: "center",
        backgroundColor: primary ? theme.brand : "transparent",
        borderWidth: primary ? 0 : 1,
        borderColor: theme.border,
        opacity: disabled ? 0.6 : 1,
      }}
    >
      <Text style={{ color: primary ? theme.brandText : theme.text, fontSize: 12, fontWeight: "700" }}>{label}</Text>
    </Pressable>
  );
}
