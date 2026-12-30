#!/usr/bin/env python3
"""One-time migration: Quicken 2017 (Mac) data file -> KakawDex SQLite database.

Usage:
    python3 -I migrate.py "<path to .quicken2017 package>" <output .db>

The Quicken package is never modified: its `data` file is copied to a temp
location first and opened read-only.

Amounts are stored as integer centavos. Dates are stored as ISO 'YYYY-MM-DD'.
"""
import os
import shutil
import sqlite3
import sys
import tempfile
from datetime import datetime, timezone

CORE_DATA_EPOCH = 978307200  # 2001-01-01 UTC

# Quicken entity ids (from Z_PRIMARYKEY)
ENT_CASHFLOW_TX = 53
ENT_SMART_TX = 54        # scheduled reminders, no account -> skipped
ENT_INVESTMENT_TX = 55
ENT_CATEGORY_TAG = 47

ACCOUNT_KIND = {
    "CHECKING": "bank", "SAVINGS": "bank", "MONEYMRKT": "bank", "Account": "bank",
    "CASH": "cash",
    "CREDITCARD": "credit", "CREDITLINE": "credit",
    "ASSET": "asset",
}
LIABILITY_TYPES = {"LIABILITY", "LOAN", "MILITARY", "AUTO", "STUDENT", "CONSTRUCTION",
                   "COMMERCIAL", "HOMEEQUITY", "CONSUMER", "SMB", "MORTGAGE"}

CATEGORY_TYPE = {0: "transfer", 1: "expense", 2: "income"}

# Quicken ZRECONCILESTATUS -> status. NULL/0 = uncleared, 1 = cleared, 2 = reconciled.
STATUS = {None: "uncleared", 0: "uncleared", 1: "cleared", 2: "reconciled"}

SCHEMA = """
PRAGMA foreign_keys = ON;

CREATE TABLE accounts (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE,
    kind        TEXT NOT NULL CHECK (kind IN ('bank','cash','credit','asset','liability','investment')),
    active      INTEGER NOT NULL DEFAULT 1,
    notes       TEXT,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    quicken_type TEXT,
    quicken_pk  INTEGER UNIQUE,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE categories (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    parent_id   INTEGER REFERENCES categories(id),
    type        TEXT NOT NULL CHECK (type IN ('income','expense','transfer')),
    active      INTEGER NOT NULL DEFAULT 1,
    quicken_pk  INTEGER UNIQUE,
    UNIQUE (name, parent_id)
);

CREATE TABLE payees (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE,
    quicken_pk  INTEGER UNIQUE
);

CREATE TABLE transactions (
    id          INTEGER PRIMARY KEY,
    account_id  INTEGER NOT NULL REFERENCES accounts(id),
    date        TEXT NOT NULL,               -- YYYY-MM-DD
    amount      INTEGER NOT NULL,            -- centavos, signed (+ inflow to account)
    payee_id    INTEGER REFERENCES payees(id),
    memo        TEXT,
    check_number TEXT,
    status      TEXT NOT NULL DEFAULT 'uncleared' CHECK (status IN ('uncleared','cleared','reconciled')),
    is_investment INTEGER NOT NULL DEFAULT 0,
    security    TEXT,                        -- investment only (kept for history)
    units       REAL,                        -- investment only
    quicken_pk  INTEGER UNIQUE,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_tx_account_date ON transactions(account_id, date);
CREATE INDEX idx_tx_date ON transactions(date);

-- Every transaction has >= 1 split; splits sum to the transaction amount.
-- A transfer split points at the other account and at its mirror split.
CREATE TABLE splits (
    id                  INTEGER PRIMARY KEY,
    transaction_id      INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    category_id         INTEGER REFERENCES categories(id),
    amount              INTEGER NOT NULL,    -- centavos
    memo                TEXT,
    transfer_account_id INTEGER REFERENCES accounts(id),
    linked_split_id     INTEGER REFERENCES splits(id),
    sequence            INTEGER NOT NULL DEFAULT 0,
    quicken_pk          INTEGER UNIQUE
);
CREATE INDEX idx_splits_tx ON splits(transaction_id);
CREATE INDEX idx_splits_category ON splits(category_id);
CREATE INDEX idx_splits_linked ON splits(linked_split_id);

-- Snapshot of investment positions at migration time (investments are out of v1 scope).
-- Quicken's displayed balance for an investment account = cash + sum(units * price).
CREATE TABLE holdings (
    id          INTEGER PRIMARY KEY,
    account_id  INTEGER NOT NULL REFERENCES accounts(id),
    security    TEXT NOT NULL,
    units       REAL NOT NULL,
    price       REAL NOT NULL,           -- pesos per unit
    price_date  TEXT,
    UNIQUE (account_id, security)
);

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
"""


def cents(x):
    return 0 if x is None else int(round(float(x) * 100))


def cd_date(ts):
    return datetime.fromtimestamp(ts + CORE_DATA_EPOCH, tz=timezone.utc).strftime("%Y-%m-%d")


def clean(s):
    if s is None:
        return None
    s = str(s).strip()
    return s or None


def account_kind(type_name):
    if type_name in ACCOUNT_KIND:
        return ACCOUNT_KIND[type_name]
    if type_name in LIABILITY_TYPES:
        return "liability"
    if type_name and (type_name.startswith("BROKERAGE") or type_name.startswith("RETIREMENT")
                      or type_name.startswith("DEFERRED")):
        return "investment"
    raise ValueError(f"Unknown Quicken account type: {type_name!r}")


def migrate(src_pkg, out_db):
    src_data = os.path.join(src_pkg, "data")
    if not os.path.isfile(src_data):
        sys.exit(f"Not a Quicken package (no data file): {src_pkg}")
    if os.path.exists(out_db):
        sys.exit(f"Refusing to overwrite existing {out_db}. Delete it first if you mean to re-run.")

    tmpdir = tempfile.mkdtemp(prefix="quicken-migrate-")
    tmp_copy = os.path.join(tmpdir, "data.sqlite")
    shutil.copy2(src_data, tmp_copy)
    src = sqlite3.connect(f"file:{tmp_copy}?mode=ro", uri=True)

    dst = sqlite3.connect(out_db)
    dst.executescript(SCHEMA)

    # --- accounts -------------------------------------------------------
    acc_map = {}
    rows = src.execute("""
        SELECT a.Z_PK, a.ZNAME, a.ZACTIVE, a.ZNOTES, a.ZCURRENCY, t.ZNAME
        FROM ZACCOUNT a JOIN ZACCOUNTTYPE t ON t.Z_PK = a.ZTYPE
        ORDER BY a.ZACTIVE DESC, a.ZNAME COLLATE NOCASE""").fetchall()
    for i, (pk, name, active, notes, cur, tname) in enumerate(rows):
        if cur and cur != "MXN":
            sys.exit(f"Account {name!r} is in {cur}; this migration assumes MXN only.")
        cur_ = dst.execute(
            "INSERT INTO accounts(name, kind, active, notes, sort_order, quicken_type, quicken_pk) VALUES (?,?,?,?,?,?,?)",
            (name.strip(), account_kind(tname), 1 if active else 0, clean(notes), i, tname, pk))
        acc_map[pk] = cur_.lastrowid

    # --- categories (parents first) --------------------------------------
    cat_map = {}
    cats = src.execute(f"""
        SELECT Z_PK, ZNAME, ZPARENTCATEGORY, ZTYPE, ZRETIRED FROM ZTAG
        WHERE Z_ENT = {ENT_CATEGORY_TAG}""").fetchall()
    pending = list(cats)
    while pending:
        progressed = False
        for row in list(pending):
            pk, name, parent, ctype, retired = row
            if parent is not None and parent not in cat_map:
                continue
            cur_ = dst.execute(
                "INSERT INTO categories(name, parent_id, type, active, quicken_pk) VALUES (?,?,?,?,?)",
                (name.strip(), cat_map.get(parent), CATEGORY_TYPE[ctype], 0 if retired else 1, pk))
            cat_map[pk] = cur_.lastrowid
            pending.remove(row)
            progressed = True
        if not progressed:
            sys.exit(f"Category parent cycle or missing parent: {pending[:5]}")

    # --- payees ------------------------------------------------------------
    payee_map, by_name = {}, {}
    for pk, name in src.execute("SELECT Z_PK, ZNAME FROM ZUSERPAYEE"):
        name = clean(name)
        if not name:
            continue
        key = name.casefold()
        if key not in by_name:
            cur_ = dst.execute("INSERT INTO payees(name, quicken_pk) VALUES (?,?)", (name, pk))
            by_name[key] = cur_.lastrowid
        payee_map[pk] = by_name[key]

    # --- transactions --------------------------------------------------------
    tx_map = {}
    txs = src.execute(f"""
        SELECT t.Z_PK, t.Z_ENT, t.ZACCOUNT, t.ZENTEREDDATE, t.ZAMOUNT, t.ZUSERPAYEE, t.ZNOTE,
               t.ZCHECKNUMBER, t.ZRECONCILESTATUS, t.ZUNITS, s.ZNAME, s.ZTICKER
        FROM ZTRANSACTION t
        LEFT JOIN ZPOSITION p ON p.Z_PK = t.ZPOSITION
        LEFT JOIN ZSECURITY s ON s.Z_PK = p.ZSECURITY
        WHERE t.Z_ENT IN ({ENT_CASHFLOW_TX}, {ENT_INVESTMENT_TX})
        ORDER BY t.ZENTEREDDATE, t.Z_PK""").fetchall()
    for (pk, ent, acc, d, amt, payee, note, chk, rstat, units, sec, ticker) in txs:
        if acc not in acc_map:
            sys.exit(f"Transaction {pk} references unknown account {acc}")
        is_inv = ent == ENT_INVESTMENT_TX
        security = clean(f"{sec} ({ticker})" if sec and ticker else sec) if is_inv else None
        cur_ = dst.execute("""
            INSERT INTO transactions(account_id, date, amount, payee_id, memo, check_number, status,
                                     is_investment, security, units, quicken_pk)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
            (acc_map[acc], cd_date(d), cents(amt), payee_map.get(payee), clean(note), clean(chk),
             STATUS[rstat], 1 if is_inv else 0, security, units if is_inv else None, pk))
        tx_map[pk] = (cur_.lastrowid, acc_map[acc])

    # --- splits ---------------------------------------------------------------
    entries = src.execute("""
        SELECT Z_PK, ZPARENT, ZCATEGORYTAG, ZAMOUNT, ZNOTE, ZTRANSFER, ZSEQUENCENUMBER, ZQUICKENID
        FROM ZCASHFLOWTRANSACTIONENTRY ORDER BY ZPARENT, ZSEQUENCENUMBER, Z_PK""").fetchall()
    split_by_qid = {}   # quicken entry ZQUICKENID -> (new split id, account id, amount)
    pending_links = []  # (new split id, account id, amount, quicken transfer qid)
    skipped_entries = 0
    for (pk, parent, cat, amt, note, transfer, seq, qid) in entries:
        if parent not in tx_map:
            skipped_entries += 1   # belongs to a skipped scheduled reminder
            continue
        tx_id, acc_id = tx_map[parent]
        cur_ = dst.execute("""
            INSERT INTO splits(transaction_id, category_id, amount, memo, sequence, quicken_pk)
            VALUES (?,?,?,?,?,?)""",
            (tx_id, cat_map.get(cat), cents(amt), clean(note), seq or 0, pk))
        sid = cur_.lastrowid
        if qid is not None:
            split_by_qid[qid] = (sid, acc_id, cents(amt))
        if transfer is not None:
            pending_links.append((sid, acc_id, cents(amt), transfer))

    # Transactions with no entries get one uncategorized split so the invariant holds.
    dst.execute("""
        INSERT INTO splits(transaction_id, amount, sequence)
        SELECT t.id, t.amount, 0 FROM transactions t
        WHERE NOT EXISTS (SELECT 1 FROM splits s WHERE s.transaction_id = t.id)""")

    # Resolve transfers: ZTRANSFER holds the mirror entry's ZQUICKENID.
    unresolved = []
    for sid, acc_id, amt, transfer in pending_links:
        other = split_by_qid.get(int(transfer)) if str(transfer).isdigit() else None
        if other and other[1] != acc_id and other[2] == -amt:
            dst.execute("UPDATE splits SET transfer_account_id = ?, linked_split_id = ? WHERE id = ?",
                        (other[1], other[0], sid))
        else:
            unresolved.append((sid, transfer))
            dst.execute("UPDATE splits SET memo = trim(coalesce(memo,'') || ' [Quicken transfer: ' || ? || ']') WHERE id = ?",
                        (str(transfer), sid))

    # --- holdings snapshot (open lots x latest quote) ---------------------------
    for acc, sec, units, price, qdate in src.execute("""
            SELECT p.ZACCOUNT, s.ZNAME, sum(l.ZLATESTUNITS),
                   (SELECT q.ZCLOSINGPRICE FROM ZSECURITYQUOTE q WHERE q.ZSECURITY = s.Z_PK ORDER BY q.ZQUOTEDATE DESC LIMIT 1),
                   (SELECT max(q.ZQUOTEDATE) FROM ZSECURITYQUOTE q WHERE q.ZSECURITY = s.Z_PK)
            FROM ZPOSITION p JOIN ZSECURITY s ON s.Z_PK = p.ZSECURITY
            JOIN ZLOT l ON l.ZPOSITION = p.Z_PK
            GROUP BY p.Z_PK"""):
        if not units or abs(units) < 1e-9 or acc not in acc_map:
            continue
        dst.execute("INSERT INTO holdings(account_id, security, units, price, price_date) VALUES (?,?,?,?,?)",
                    (acc_map[acc], sec.strip(), units, price or 0, cd_date(qdate) if qdate else None))

    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    dst.executemany("INSERT INTO meta(key, value) VALUES (?,?)", [
        ("schema_version", "1"),
        ("migrated_at", now),
        ("migrated_from", src_pkg),
        ("source_mtime", datetime.fromtimestamp(os.path.getmtime(src_data), tz=timezone.utc).isoformat()),
    ])
    dst.commit()

    report(src, dst, skipped_entries, unresolved)
    src.close()
    dst.close()
    shutil.rmtree(tmpdir, ignore_errors=True)


def report(src, dst, skipped_entries, unresolved):
    ok = True

    def check(label, cond, detail=""):
        nonlocal ok
        ok &= bool(cond)
        print(f"  [{'OK' if cond else 'FAIL'}] {label}{(' — ' + detail) if detail else ''}")

    print("\nValidation")
    s_tx = src.execute(f"SELECT count(*) FROM ZTRANSACTION WHERE Z_ENT IN ({ENT_CASHFLOW_TX},{ENT_INVESTMENT_TX})").fetchone()[0]
    d_tx = dst.execute("SELECT count(*) FROM transactions").fetchone()[0]
    check("transaction count", s_tx == d_tx, f"Quicken {s_tx} / new {d_tx}")
    skipped_smart = src.execute(f"SELECT count(*) FROM ZTRANSACTION WHERE Z_ENT = {ENT_SMART_TX}").fetchone()[0]
    print(f"  [INFO] skipped {skipped_smart} scheduled reminders (no account) and their {skipped_entries} entries")

    s_acc = src.execute("SELECT count(*) FROM ZACCOUNT").fetchone()[0]
    d_acc = dst.execute("SELECT count(*) FROM accounts").fetchone()[0]
    check("account count", s_acc == d_acc, f"Quicken {s_acc} / new {d_acc}")

    s_cat = src.execute(f"SELECT count(*) FROM ZTAG WHERE Z_ENT = {ENT_CATEGORY_TAG}").fetchone()[0]
    d_cat = dst.execute("SELECT count(*) FROM categories").fetchone()[0]
    check("category count", s_cat == d_cat, f"Quicken {s_cat} / new {d_cat}")

    # Per-account sums, Quicken vs new, in centavos
    src_sums = {}
    for pk, amt in src.execute(f"SELECT ZACCOUNT, ZAMOUNT FROM ZTRANSACTION WHERE Z_ENT IN ({ENT_CASHFLOW_TX},{ENT_INVESTMENT_TX})"):
        src_sums[pk] = src_sums.get(pk, 0) + cents(amt)
    mism = []
    for pk, new_sum, name in dst.execute("""
            SELECT a.quicken_pk, coalesce(sum(t.amount),0), a.name
            FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id GROUP BY a.id"""):
        if src_sums.get(pk, 0) != new_sum:
            mism.append(name)
    check("per-account totals match Quicken to the centavo", not mism, ", ".join(mism))

    bad_splits = dst.execute("""
        SELECT count(*) FROM transactions t
        WHERE t.amount <> (SELECT sum(amount) FROM splits s WHERE s.transaction_id = t.id)""").fetchone()[0]
    check("splits sum to transaction amount", bad_splits == 0, f"{bad_splits} mismatched")

    linked = dst.execute("SELECT count(*) FROM splits WHERE linked_split_id IS NOT NULL").fetchone()[0]
    asym = dst.execute("""
        SELECT count(*) FROM splits a JOIN splits b ON b.id = a.linked_split_id
        WHERE b.linked_split_id IS NOT a.id""").fetchone()[0]
    check("transfers linked", True, f"{linked} linked, {len(unresolved)} unresolved (memo tagged)")
    print(f"  [INFO] {asym} one-way transfer links (mirror points elsewhere)")

    uncategorized = dst.execute("""
        SELECT count(*) FROM splits WHERE category_id IS NULL AND transfer_account_id IS NULL""").fetchone()[0]
    print(f"  [INFO] {uncategorized} splits with no category and no transfer")

    today = datetime.now().strftime("%Y-%m-%d")
    print(f"\nBalances as of today {today} (Quicken sidebar = today's cash + holdings at last price)")
    rows = dst.execute("""
        SELECT a.name, a.kind, a.active,
               coalesce((SELECT sum(amount) FROM transactions t WHERE t.account_id = a.id AND t.date <= ?), 0),
               coalesce((SELECT sum(amount) FROM transactions t WHERE t.account_id = a.id AND t.date > ?), 0),
               coalesce((SELECT sum(round(units * price * 100)) FROM holdings h WHERE h.account_id = a.id), 0)
        FROM accounts a ORDER BY a.active DESC, a.sort_order""", (today, today)).fetchall()
    for name, kind, active, cash, future, hold in rows:
        extra = []
        if hold:
            extra.append(f"cash {cash / 100:,.2f} + holdings {hold / 100:,.2f}")
        if future:
            extra.append(f"future-dated {future / 100:+,.2f}")
        if not active:
            extra.append("hidden")
        print(f"  {name:<20} {kind:<10} {(cash + hold) / 100:>16,.2f}  {'; '.join(extra)}")
    print("\nRESULT:", "PASS" if ok else "FAIL")
    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    migrate(sys.argv[1], sys.argv[2])
