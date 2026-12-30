#!/usr/bin/env python3
"""Import monthly budgets from a Quicken 2017 (Mac) data file into an existing KakawDex database.

Usage:
    python3 -I import_budgets.py "<.quicken2017 package or its data file>" <kakawdex .db> [--month YYYY-MM] [--apply] [--replace]

Without --apply it only prints what it would import. The Quicken file is copied to a temp
location and opened read-only. Categories are matched by Quicken id (categories.quicken_pk),
so the database must come from migrate.py run on the same Quicken file (or an older copy of it).

Quicken keeps a target per category per month; KakawDex has one fixed monthly amount. The
amount taken is each category's target for --month (default: the latest month up to today
that has targets).

In Quicken a parent's budget is the total for it and its subcategories. In KakawDex a parent's
budget covers only spending that isn't under a subcategory with its own budget. So a parent
gets its Quicken total minus the totals of its budgeted subcategories, and is skipped if
nothing is left (all of its budget lives in subcategories).
"""
import argparse
import os
import shutil
import sqlite3
import sys
import tempfile
from datetime import date

PERIOD_MONTHLY = 9  # ZBUDGETLINEITEM.ZPERIOD for monthly budgets


def cents(x):
    return 0 if x is None else int(round(float(x) * 100))


def open_quicken(path):
    data = os.path.join(path, "data") if os.path.isdir(path) else path
    if not os.path.isfile(data):
        sys.exit(f"not found: {data}")
    tmp = tempfile.mkdtemp(prefix="kakawdex-qbudget-")
    copy = os.path.join(tmp, "data")
    shutil.copyfile(data, copy)
    return sqlite3.connect(f"file:{copy}?mode=ro", uri=True), tmp


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("quicken")
    ap.add_argument("db")
    ap.add_argument("--month", help="YYYY-MM whose Quicken targets to use")
    ap.add_argument("--apply", action="store_true", help="write to the database (default: preview only)")
    ap.add_argument("--replace", action="store_true", help="delete existing KakawDex budgets first")
    args = ap.parse_args()

    src, tmp = open_quicken(args.quicken)
    try:
        if not src.execute("SELECT 1 FROM sqlite_master WHERE name = 'ZBUDGETTARGET'").fetchone():
            sys.exit("this Quicken file has no budget tables (is it an empty or rewritten data file?)")

        if args.month:
            y, m = args.month.split("-")
            month = int(y) * 100 + int(m)
        else:
            today = date.today()
            month = src.execute(
                "SELECT max(ZEFFECTIVEDATEINT) FROM ZBUDGETTARGET WHERE ZEFFECTIVEDATEINT <= ? AND ZEFFECTIVEDATEINT > 190001 AND ZAMOUNT <> 0",
                (today.year * 100 + today.month,),
            ).fetchone()[0]
            if month is None:
                sys.exit("no budget targets found")

        # Each line item's target in effect for that month (the latest one at or before it).
        rows = src.execute(
            """
            SELECT l.ZCATEGORYTAG, l.ZPERIOD,
                   (SELECT bt.ZAMOUNT FROM ZBUDGETTARGET bt
                     WHERE bt.ZLINEITEM = l.Z_PK AND bt.ZEFFECTIVEDATEINT <= ? AND bt.ZEFFECTIVEDATEINT > 190001
                     ORDER BY bt.ZEFFECTIVEDATEINT DESC LIMIT 1)
            FROM ZBUDGETLINEITEM l
            """,
            (month,),
        ).fetchall()
    finally:
        src.close()
        shutil.rmtree(tmp, ignore_errors=True)

    dst = sqlite3.connect(args.db)
    dst.execute("PRAGMA foreign_keys = ON")
    if not dst.execute("SELECT 1 FROM sqlite_master WHERE name = 'budgets'").fetchone():
        sys.exit("the database has no budgets table yet: start the KakawDex server once (it adds it), then run this again")
    cats = {pk: (cid, parent, name, ctype) for cid, parent, name, ctype, pk in dst.execute(
        "SELECT id, parent_id, name, type, quicken_pk FROM categories WHERE quicken_pk IS NOT NULL")}
    by_id = {cid: (parent, name) for cid, parent, name in dst.execute("SELECT id, parent_id, name FROM categories")}
    ctype_of = dict(dst.execute("SELECT id, type FROM categories"))

    def path(cid):
        parent, name = by_id[cid]
        return f"{path(parent)}:{name}" if parent else name

    totals, skipped = {}, []
    for tag, period, amount in rows:
        amt = abs(cents(amount))
        if not amt:
            continue
        c = cats.get(str(tag)) or cats.get(tag)
        if not c:
            skipped.append(f"Quicken category {tag}: not in the database")
            continue
        cid, _, _, ctype = c
        if ctype == "transfer":
            skipped.append(f"{path(cid)}: transfer")
            continue
        if period != PERIOD_MONTHLY:
            skipped.append(f"{path(cid)}: not a monthly budget in Quicken (period {period}), {amt / 100:,.2f}")
            continue
        totals[cid] = amt

    # Parent = its Quicken total minus the totals of its nearest budgeted descendants.
    def nearest_budgeted_ancestor(cid):
        parent = by_id[cid][0]
        while parent is not None:
            if parent in totals:
                return parent
            parent = by_id[parent][0]
        return None

    inner = {cid: 0 for cid in totals}
    for cid in totals:
        anc = nearest_budgeted_ancestor(cid)
        if anc is not None:
            inner[anc] += totals[cid]

    plan = []
    for cid, total in totals.items():
        own = total - inner[cid]
        if own > 0:
            plan.append((path(cid), cid, own, total))
        elif own < 0:
            skipped.append(f"{path(cid)}: its subcategories add up to more than its total ({inner[cid] / 100:,.2f} > {total / 100:,.2f}); only the subcategories are imported")
    plan.sort()

    print(f"Quicken targets for {month // 100}-{month % 100:02d}:")
    for p, _, own, total in plan:
        note = f"   (Quicken total {total / 100:,.2f} incl. subcategories)" if own != total else ""
        print(f"  {p:<45} {own / 100:>12,.2f}{note}")
    for kind in ("expense", "income"):
        total = sum(o for _, cid, o, _ in plan if ctype_of[cid] == kind)
        print(f"  {'= ' + kind + ' total':<45} {total / 100:>12,.2f}")
    for s in skipped:
        print("  skipped:", s)

    existing = dst.execute("SELECT count(*) FROM budgets").fetchone()[0]
    if not args.apply:
        print(f"\nPreview only. {existing} budgets already in the database. Run again with --apply to import.")
        return
    if existing and not args.replace:
        sys.exit(f"\nThe database already has {existing} budgets. Use --replace to delete them first.")
    with dst:
        if args.replace:
            dst.execute("DELETE FROM budgets")
        dst.executemany("INSERT INTO budgets (category_id, amount) VALUES (?, ?)", [(cid, own) for _, cid, own, _ in plan])
    print(f"\nImported {len(plan)} budgets.")


if __name__ == "__main__":
    main()
