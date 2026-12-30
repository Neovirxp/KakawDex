# KakawDex

> The Maya counted kakaw beans. I count pesos. Same idea, better database.

**Ancient currency, modern stack.** KakawDex is a self-hosted personal ledger: a small server on your own computer holds your data, and a mobile app (iOS and Android) talks to it over your private network. There is no cloud service, no subscription and no third party holding your finances.

It started as a way out of Quicken for Mac, so it can import your complete Quicken history.

## Status

Early development.

| Piece | State |
|---|---|
| Quicken 2017 (Mac) importer | Working |
| API server | Planned |
| Mobile app (React Native / Expo) | Planned |
| Reports | Planned |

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
