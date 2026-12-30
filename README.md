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
| GET / POST | `/categories` | nested categories with full `path` |
| GET | `/payees?q=` | for autocomplete, most recent first |
| GET | `/transactions?account_id=&from=&to=&q=&category_id=&status=&limit=&cursor=` | register, newest first, running balance when filtered by account |
| GET / PUT / DELETE | `/transactions/:id` | full transaction with splits |
| POST | `/transactions` | create; send a `client_id` so offline retries are idempotent |
| PATCH | `/transactions/:id/status` | uncleared / cleared / reconciled |
| GET | `/reports/spending?from=&to=&type=expense\|income&level=top\|leaf` | totals by category |
| GET | `/reports/cashflow?from=&to=` | income vs expenses per month (transfers excluded) |
| GET | `/reports/net-worth?from=&to=&include_hidden=` | assets, liabilities and net worth at each month end |

A transaction is a list of splits. A split has either a `category_id` or a `transfer_account_id`. For a transfer split, the server creates and keeps in sync the mirror transaction in the other account.

```json
{ "account_id": 1, "date": "2026-01-10", "payee": "Grocery Store", "client_id": "8f0c…",
  "splits": [{ "amount": -25050, "category_id": 12 }] }
```

```bash
cd server && npm test
```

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
