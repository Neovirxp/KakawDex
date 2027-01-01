# KakawDex

> The Maya counted kakaw beans. I count pesos. Same idea, better database.

**Ancient currency, modern stack.** KakawDex is a self-hosted personal ledger: a small server on your own computer holds your data, and a mobile app (iOS and Android) talks to it over your private network. There is no cloud service, no subscription and no third party holding your finances.

It started as a way out of Quicken for Mac, so it can import your complete Quicken history.

## Status

Early development.

| Piece | State |
|---|---|
| Quicken 2017 (Mac) importer | Working |
| API server | Working |
| Mobile app (React Native / Expo) | Working (Expo Go) |
| Reports | Working |

v1 scope: accounts, register (transactions, splits, transfers, cleared/reconciled status) and reports. Budgets, scheduled transactions and full investment tracking come later.

## How it works

```
 phone (KakawDex app)  ──── private network (e.g. Tailscale) ────  your computer (KakawDex server + SQLite)
```

- **Your data stays on your machine.** It is a single SQLite file.
- **Private network of your choice.** [Tailscale](https://tailscale.com) is the documented option, but anything that lets your phone reach your computer works. The server is configured through environment variables: host, port, auth token and database path.
- **Offline capture.** The app queues entries you make while the server is unreachable and syncs them later.

## Importing from Quicken

Supported source: **Quicken 2017+ for Mac** (`.quicken2017` packages, Core Data SQLite).

```bash
mkdir -p data
python3 -I migration/migrate.py "/path/to/Your Data.quicken2017" data/kakawdex.db
```

- The importer copies the file before reading it and opens the copy read-only. **Your Quicken file is never modified.**
- It brings over accounts (including hidden ones), categories with their hierarchy, payees, transactions, splits, linked transfers, cleared/reconciled status, check numbers and memos. It also snapshots investment holdings, so account balances match what Quicken shows.
- It ends with a validation report: record counts, per-account totals checked against Quicken to the centavo, split integrity and transfer linkage. It also prints today's balance per account, so you can compare against the Quicken sidebar.
- Amounts are stored as integer cents. Currently single-currency.
- Scheduled reminders are not imported yet.

Budgets come over separately, into a database made by the step above (start the server once first so it adds the budgets table):

```bash
python3 -I migration/import_budgets.py "/path/to/Your Data.quicken2017" data/kakawdex.db          # preview
python3 -I migration/import_budgets.py "/path/to/Your Data.quicken2017" data/kakawdex.db --apply  # import
```

It takes each category's Quicken target for the latest month up to today (`--month YYYY-MM` to choose another). Quicken budgets a parent as the total of it and its subcategories; KakawDex budgets a parent only for spending outside its budgeted subcategories, so parents get their total minus their subcategories' budgets. The preview prints both, plus income and expense totals to compare with Quicken.

Saved reports ("My reports" in Quicken's Reports menu) come over the same way:

```bash
python3 -I migration/import_reports.py "/path/to/Your Data.quicken2017" data/kakawdex.db          # preview
python3 -I migration/import_reports.py "/path/to/Your Data.quicken2017" data/kakawdex.db --apply  # import
```

Each becomes a report under **My reports**, with its type (summary, comparison, transactions), rows (categories or payees), columns per period, dates, accounts left out and category / payee selection. Running it again updates them instead of adding copies. Quicken stores relative date ranges ("year to date"…) as bare numbers; the preview says which ones it had to guess, so check them in the app.

Requires Python 3.9+ and nothing else.

## Running the server

Requires Node.js 22.13+ (see `.nvmrc`).

```bash
cd server
npm install
cp .env.example .env      # then set KAKAWDEX_TOKEN (npm run token) and KAKAWDEX_HOST
npm run dev               # or: npm run build && npm start
```

With no database file, the server creates one with a default set of categories. To use your Quicken history, run the importer first.

To reach the server from your phone over Tailscale, set `KAKAWDEX_HOST` to the machine's Tailscale IP (`tailscale ip -4`). The server listens only on that interface, and every request needs the bearer token.

### API

All amounts are integer cents. Every endpoint except `/health` needs `Authorization: Bearer <KAKAWDEX_TOKEN>`.

| Method | Path | |
|---|---|---|
| GET | `/health` | liveness |
| GET | `/accounts` | accounts with today's balance (`balance` = cash + holdings, like Quicken's sidebar), `future_amount` |
| POST / PATCH | `/accounts`, `/accounts/:id` | create (optional opening balance) / rename, hide, reorder |
| DELETE | `/accounts/:id` | only while the account has no transactions (otherwise hide it) |
| GET / POST | `/categories` | nested categories with full `path`, in tree order |
| PATCH | `/categories/:id` | rename, move under another parent, hide |
| POST | `/categories/:id/merge` | `{into_id}`: move its lines and subcategories into another category, then delete it |
| GET | `/payees?q=` | for autocomplete, most recent first |
| GET | `/transactions?account_id=&from=&to=&q=&category_id=&payee_id=&status=&sort=&limit=&cursor=` | register (newest first by default; `sort=date_desc\|date_asc\|amount_desc\|amount_asc\|payee_asc`), running balance when filtered by account, `category_amount` when filtered by category |
| GET / PUT / DELETE | `/transactions/:id` | full transaction with splits |
| POST | `/transactions` | create; send a `client_id` so offline retries are idempotent |
| PATCH | `/transactions/:id/status` | uncleared / cleared / reconciled |
| GET | `/transactions/uncategorized` | transactions with a split that has no category or transfer (reconcile adjustments excluded), each with a suggested category; `/transactions/uncategorized/count` for badges |
| GET | `/budget/trend?month=YYYY-MM` | budgeted spending, budget and unbudgeted totals for the 12 months ending at `month` |
| GET | `/reports/balances?from=&to=&account_id=&include_hidden=` | month-end balance of each account (or one) over the range, for charts |
| POST | `/reports/custom` | run a report definition (summary / comparison / transactions, filters) and get its table |
| GET, POST | `/saved-reports` | list or save report definitions |
| GET, PUT, DELETE | `/saved-reports/:id` | one saved report |
| GET | `/budget/:category_id?month=YYYY-MM` | one budget line: budget vs actual, the subcategories it covers, sub-budgets, the split lines behind it and the last 12 months |
| POST | `/transactions/categorize` | `{items: [{id, category_id \| transfer_account_id}]}`: categorize single-split transactions, all or nothing |
| GET | `/reports/spending?from=&to=&type=expense\|income&level=top\|leaf` | totals by category |
| GET | `/reports/cashflow?from=&to=` | income vs expenses per month (transfers excluded) |
| GET | `/reports/net-worth?from=&to=&include_hidden=` | assets, liabilities and net worth at each month end |
| GET | `/reports/payees?from=&to=&type=expense\|income` | totals by payee |
| GET / POST | `/backup` | last backup and settings / back up now |
| GET / POST | `/schedules` | recurring reminders with `status` (overdue, due, upcoming, finished) / create one |
| GET / PUT / DELETE | `/schedules/:id` | one reminder |
| POST | `/schedules/:id/enter` · `/schedules/:id/skip` | record this occurrence (body may override amount, date, splits; `client_id` makes it idempotent) or skip it; both advance `next_date` |
| GET | `/budget?month=YYYY-MM` | budget vs actual for a month: spending counts toward the nearest budgeted category at or above it, the rest is listed as unbudgeted; includes a 3-month average per line |
| GET · PUT / DELETE | `/budgets` · `/budgets/:category_id` | fixed monthly amount per category (no rollover) |
| GET | `/accounts/:id/reconcile?through=YYYY-MM-DD` | reconciled and cleared balances, last statement, and the unreconciled transactions up to that date (plus later cleared ones) |
| POST | `/accounts/:id/statement` | body: a credit card statement PDF (`Content-Type: application/pdf`). Returns its date, balance owed and lines, each paired with a matching transaction when there is one. Changes nothing; the PDF isn't kept |
| POST | `/accounts/:id/status` | `{ids, status: cleared\|uncleared}`: mark many at once; reconciled ones are left alone |
| POST | `/accounts/:id/reconcile` | `{statement_date, ending_balance, adjust}`: when the cleared balance equals the statement, turn every cleared transaction into reconciled; with `adjust: true` a "Balance Adjustment" covers the difference first. Otherwise 409 |

A transaction is a list of splits. A split has either a `category_id` or a `transfer_account_id`. For a transfer split, the server creates and keeps in sync the mirror transaction in the other account.

```json
{ "account_id": 1, "date": "2026-01-10", "payee": "Grocery Store", "client_id": "8f0c…",
  "splits": [{ "amount": -25050, "category_id": 12 }] }
```

```bash
cd server && npm test
```

## Backups

Set `KAKAWDEX_BACKUP_DIR` in `server/.env` to a folder that is copied off the machine (Dropbox, iCloud Drive):

```
KAKAWDEX_BACKUP_DIR="~/Library/CloudStorage/Dropbox/KakawDex Backups"
KAKAWDEX_BACKUP_KEEP=30     # daily files kept
KAKAWDEX_BACKUP_HOURS=24    # how often the running server backs up
```

The server backs up shortly after it starts and then on that interval; `npm run backup` (in `server/`)
makes one on demand, and the app's Settings shows the last backup with a "Back up now" button.
Each backup is `kakawdex-YYYY-MM-DD.db`: SQLite's online backup of the live database, checked
(`quick_check` and a transaction count against the live database) and written under a temporary
name before it appears, so a synced folder never uploads a partial file. It is a single
self-contained SQLite file. Only files named like that are ever pruned.

To restore: stop the server, copy the backup over `data/kakawdex.db` (remove any
`kakawdex.db-wal` / `kakawdex.db-shm` next to it), and start the server again.

## Reconciling

Like Quicken: open an account and choose **Reconcile**. Enter the statement's ending date and balance (for credit cards, the amount owed as shown on the statement), then tick each transaction that appears on it. When the difference is zero, **Finish** turns them into reconciled (`R`). Marks are saved as you go, so you can finish later. If you can't find the difference, you can finish with a "Balance Adjustment" transaction for it.

### Importing a credit card statement

On the reconcile screen, **Import statement (PDF)** reads a Mexican credit card statement in the standard (CONDUSEF) layout used by Citibanamex, HSBC and others: the cut-off date, the total balance owed and every movement. Each line is paired with a transaction you already have (same amount, close date); those get marked, and the ones missing can be added as cleared transactions, with the bank's description as the memo. Months-without-interest purchases are added once at full price, and their monthly installments are left out. A purchase paid with the card's cashback comes paired with the cashback credit; the pair nets to zero on the card, so it's left out too, and if the purchase is already recorded in another account (a separate cashback account, say) the review says where. When the statement has a cashback box (earned / expired / balance), the review offers to add what was earned as a deposit in the account where the card's cashback is tracked; it suggests the account those cashback purchases are recorded in and remembers the choice (`rewards_account_id` on the card, also set under **Rewards go to** when editing a credit card). A points box (Citibanamex Premia: opening points, earned / redeemed / expired / adjusted, closing points) is read too, only when the points add up, and valued in pesos at the rate the statement itself shows. If a deposit of exactly what was earned is already in that account near the cut-off (entered by hand), the review points it out and leaves the box unticked. On an account's first reconciliation it can also mark everything before the statement period. Then you finish reconciling as usual.

Statements in other layouts (older ones, bank accounts) aren't read yet; enter the date and balance by hand.

## My reports

Besides the standard reports, **Reports → New report** builds your own, like Quicken's custom reports: a **summary** (categories or payees in rows, one total or a column per month, quarter or year), a **comparison** of two periods (with the difference and %), or a **list of transactions** (grouped by category, payee or account, or by date or amount). Dates can be relative (this month, year to date, last 12 months, all dates…) or fixed, and you can leave out accounts, include hidden ones, and pick categories (a category takes its subcategories with it) and payees. Transfers between your accounts never count. Tap a number to see the transactions behind it. **Save as…** keeps it under **My reports**.

## Categorizing

**Uncategorized** (sidebar on desktop, a banner on the budget screen) lists every transaction without a category, with a suggestion learned from the register itself: the line's payee and memo are compared word by word with categorized transactions, rarer words counting more, and the category (or transfer account) with the clear majority wins. Clear suggestions start checked; weaker ones say "check" and start unchecked; lines nothing resembles stay blank. Picking a category for one line also sets the lines with the same description, and **Apply** saves the checked ones in one go. Statement imports use the same suggestions: lines added from a statement get a category when the suggestion is clear.

## Desktop (web)

The server also serves the app as a web page, with a desktop layout in wide windows: a Quicken-style sidebar (sections, accounts by group with balances, net worth) and the register as a table (status, date, number, payee, category, memo, payment, deposit, balance; click a column to sort, the status cell to mark cleared).

```bash
cd server
npm run build:web     # builds app/dist; the server picks it up without a restart
```

Then open `http://<KAKAWDEX_HOST>:<KAKAWDEX_PORT>` in a browser. The server address is filled in; paste the token, or the line `npm run pair` prints. The page itself is public, the data still needs the token. Set `KAKAWDEX_WEB_DIR` to serve a build from elsewhere, or to an empty value to turn this off.

## Running the app

Requires Node.js 22.13+ (see `.nvmrc`) and the **Expo Go** app on your phone (iOS or Android).

```bash
cd app
npm install
npx expo start
```

Scan the QR that Expo prints with your phone. Your phone must be able to reach your computer (same Wi-Fi, or over Tailscale: `REACT_NATIVE_PACKAGER_HOSTNAME=$(tailscale ip -4) npx expo start`).

On first launch the app asks for your server. On the server, run `npm run pair` and scan the QR it shows. It holds the server address and token.

What the app does:

- **Accounts:** grouped like Quicken's sidebar, with net worth, scheduled (future-dated) amounts and hidden accounts.
- **Register:** each account's transactions with a running balance, search and infinite scroll. Long-press toggles cleared.
- **Quick entry:** expense, income or transfer, with payee autocomplete that remembers the last category used.
- **Offline capture:** with no connection, a new transaction is saved on the phone and synced later, with no duplicates.
- **Reports:** net worth over time, spending by category, income vs expenses.
- Spanish or English, following the phone's language. Light and dark mode.

> Expo Go can talk to the server over plain HTTP. Installable builds (iOS ATS, Android cleartext rules) need HTTPS: put the server behind [`tailscale serve`](https://tailscale.com/kb/1312/serve), which gives it a valid certificate on your tailnet, and pair with `npm run pair -- --url https://<machine>.<tailnet>.ts.net`.

## Data model

| Table | Purpose |
|---|---|
| `accounts` | bank, cash, credit, asset, liability, investment |
| `categories` | income / expense / transfer, nested |
| `payees` | |
| `transactions` | date, amount (cents), payee, memo, status |
| `splits` | ≥ 1 per transaction, summing to its amount; transfer splits link to their mirror |
| `holdings` | investment position snapshot (units × last price) |

## License

[GPL-3.0](LICENSE)
