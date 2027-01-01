#!/usr/bin/env python3
"""Import saved ("Flex") reports from a Quicken 2017 (Mac) data file into an existing KakawDex database.

Usage:
    python3 -I import_reports.py "<.quicken2017 package or its data file>" <kakawdex .db> [--apply]

Without --apply it only prints what it would import. The Quicken file is copied to a temp
location and opened read-only. Accounts, categories and payees are matched by Quicken id
(quicken_pk), so the database must come from migrate.py run on the same Quicken file (or an
older copy of it). Running it again updates the reports it imported before (saved_reports.source
is "quicken:<id>") instead of adding them twice.

What carries over: the report type (summary, comparison, transactions), rows by category or
payee, columns per month / quarter / year, the date range(s), the accounts left out, whether
hidden accounts count, and the category and payee selection. Quicken's built-in reports are
not imported (KakawDex has its own), and neither are tag filters.

Quicken keeps relative date ranges ("year to date", ...) as a bare number whose meaning isn't
in the file; those are mapped by RANGE_CODES below and reported, so they can be checked.
"""
import argparse
import json
import os
import plistlib
import shutil
import sqlite3
import sys
import tempfile

# Quicken's dateRangeOption values; 0 is a custom range with explicit dates. Unknown codes fall
# back to "all" and are flagged.
RANGE_CODES = {9: "all", 11: "ytd"}


def open_quicken(path):
    data = os.path.join(path, "data") if os.path.isdir(path) else path
    if not os.path.isfile(data):
        sys.exit(f"not found: {data}")
    tmp = tempfile.mkdtemp(prefix="kakawdex-qreports-")
    copy = os.path.join(tmp, "data")
    shutil.copyfile(data, copy)
    return sqlite3.connect(f"file:{copy}?mode=ro", uri=True), tmp


def unarchive(blob):
    """An NSKeyedArchiver plist as plain Python dicts / lists / values."""
    p = plistlib.loads(blob)
    objs = p["$objects"]

    def r(x):
        if isinstance(x, plistlib.UID):
            x = objs[x.data]
        if isinstance(x, dict):
            if "NS.keys" in x:
                return {r(k): r(v) for k, v in zip(x["NS.keys"], x["NS.objects"])}
            if "NS.objects" in x:
                return [r(v) for v in x["NS.objects"]]
            if "NS.string" in x:
                return x["NS.string"]
            if "NS.time" in x:
                return x["NS.time"]
            return {k: r(v) for k, v in x.items() if k != "$class"}
        return None if x == "$null" else x

    top = p["$top"]
    return r(top["root"] if "root" in top else next(iter(top.values())))


def date_range(params, n, notes):
    code = params.get(f"dateRangeOption{n}", 0)
    if code == 0:
        start, end = params.get(f"customStartDate{n}"), params.get(f"customEndDate{n}")
        if start and end:
            return {"preset": "custom", "from": start, "to": end}
        notes.append(f"range {n} has no dates; using all dates")
        return {"preset": "all"}
    preset = RANGE_CODES.get(code)
    if preset is None:
        notes.append(f"unknown Quicken date range {code}; using all dates")
        return {"preset": "all"}
    notes.append(f"Quicken relative date range {code} imported as {preset!r}: check it")
    return {"preset": preset}


def convert(params, maps, notes):
    """A Quicken Flex report's parameters as a KakawDex report definition."""
    kind = {"summary": "summary", "comparison": "comparison", "transaction": "transactions"}.get(params.get("kind"))
    if not kind:
        raise ValueError(f"unsupported report kind {params.get('kind')!r}")
    group_by = "payee" if params.get("sortOption") == "payee" else "category"
    d = {
        "kind": kind,
        "group_by": group_by,
        "interval": "none",
        "range": date_range(params, 1, notes),
        "exclude_accounts": [],
        "include_hidden": bool(params.get("includeHiddenAccounts")),
        "categories": None,
        "payees": None,
        "sort": "name",
    }
    if kind == "summary" and params.get("columnsOption") == "time":
        d["interval"] = {"month": "month", "quarter": "quarter", "year": "year"}.get(params.get("intervalOption"), "none")
    if kind == "comparison":
        d["range2"] = date_range(params, 2, notes)

    def mapped(states, which, table):
        ids, missing = [], 0
        for qid, state in (states or {}).items():
            if state != which:
                continue
            kid = maps[table].get(int(qid))
            if kid is None:
                missing += 1
            else:
                ids.append(kid)
        return sorted(set(ids)), missing

    acc = params.get("accountStates") or {}
    d["exclude_accounts"], miss = mapped(acc, "excluded", "accounts")
    if miss:
        notes.append(f"{miss} left-out account(s) no longer exist")

    cats = params.get("categoryStates") or {}
    inc = [q for q, s in cats.items() if s == "included"]
    exc = [q for q, s in cats.items() if s == "excluded"]
    if exc:
        # Keep whichever list is shorter; an exclude list also lets categories made later count.
        mode = "include" if len(inc) < len(exc) else "exclude"
        ids, miss = mapped(cats, mode + "d", "categories")
        d["categories"] = {"mode": mode, "ids": ids}
        if miss:
            notes.append(f"{miss} selected categor{'y' if miss == 1 else 'ies'} not in KakawDex")
        if mode == "include" and not ids:
            notes.append("none of its categories exist in KakawDex: the report will be empty")

    # Quicken marks every payee "excluded" when none is picked; only an explicit pick filters.
    pay = params.get("payeeStates") or {}
    picked, miss = mapped(pay, "included", "payees")
    if picked or miss:
        d["payees"] = picked
    return d


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("quicken")
    ap.add_argument("db")
    ap.add_argument("--apply", action="store_true", help="write to the database (default: preview only)")
    args = ap.parse_args()

    src, tmp = open_quicken(args.quicken)
    try:
        if not src.execute("SELECT 1 FROM sqlite_master WHERE name = 'ZREPORT'").fetchone():
            sys.exit("this Quicken file has no reports table (is it an empty or rewritten data file?)")
        dst = sqlite3.connect(args.db)
        if not dst.execute("SELECT 1 FROM sqlite_master WHERE name = 'saved_reports'").fetchone():
            sys.exit("the KakawDex database has no saved_reports table yet: start the server once to upgrade it")

        def kmap(ktable, qtable):
            by_pk = {pk: kid for kid, pk in dst.execute(f"SELECT id, quicken_pk FROM {ktable} WHERE quicken_pk IS NOT NULL")}
            return {qid: by_pk[pk] for pk, qid in src.execute(f"SELECT Z_PK, ZQUICKENID FROM {qtable} WHERE ZQUICKENID IS NOT NULL") if pk in by_pk}

        maps = {"accounts": kmap("accounts", "ZACCOUNT"), "categories": kmap("categories", "ZTAG"), "payees": kmap("payees", "ZUSERPAYEE")}

        rows = src.execute(
            "SELECT Z_PK, ZNAME, ZPARAMETERS FROM ZREPORT WHERE ZBASENAME = 'Flex' AND ZPARAMETERS IS NOT NULL ORDER BY ZNAME"
        ).fetchall()
        if not rows:
            print("no saved reports found")
        done = 0
        for pk, name, blob in rows:
            notes = []
            try:
                definition = convert(unarchive(blob), maps, notes)
            except Exception as e:  # one odd report shouldn't stop the rest
                print(f"- {name}: skipped ({e})")
                continue
            source = f"quicken:{pk}"
            exists = dst.execute("SELECT id FROM saved_reports WHERE source = ?", (source,)).fetchone()
            summary = f"{definition['kind']}, by {definition['group_by']}"
            if definition["interval"] != "none":
                summary += f", per {definition['interval']}"
            r = definition["range"]
            summary += f", {r['from']} to {r['to']}" if r["preset"] == "custom" else f", {r['preset']}"
            if definition["exclude_accounts"]:
                summary += f", {len(definition['exclude_accounts'])} account(s) left out"
            if definition["categories"]:
                summary += f", {definition['categories']['mode']} {len(definition['categories']['ids'])} categories"
            print(f"- {name}: {'update' if exists else 'new'} ({summary})")
            for n in notes:
                print(f"    note: {n}")
            if args.apply:
                body = json.dumps(definition)
                if exists:
                    dst.execute(
                        "UPDATE saved_reports SET name = ?, definition = ?, updated_at = datetime('now') WHERE id = ?", (name, body, exists[0])
                    )
                else:
                    dst.execute("INSERT INTO saved_reports(name, definition, source) VALUES (?, ?, ?)", (name, body, source))
                done += 1
        if args.apply:
            dst.commit()
            print(f"imported {done} report(s)")
        else:
            print("preview only; run again with --apply to import")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
