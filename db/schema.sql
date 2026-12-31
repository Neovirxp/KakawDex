-- KakawDex database schema (shared by migration/migrate.py and the server).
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
    updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
    rewards_account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL  -- where a card's cashback is tracked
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
    client_id   TEXT UNIQUE,                 -- set by the app; makes offline retries idempotent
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

-- Recurring reminders: the user confirms each occurrence, which then becomes a transaction.
CREATE TABLE IF NOT EXISTS schedules (
  id          INTEGER PRIMARY KEY,
  account_id  INTEGER NOT NULL REFERENCES accounts(id),
  payee_id    INTEGER REFERENCES payees(id),
  memo        TEXT,
  amount      INTEGER NOT NULL,             -- cents, = sum of splits
  splits      TEXT NOT NULL,                -- JSON [{amount, category_id, transfer_account_id, memo}]
  frequency   TEXT NOT NULL CHECK (frequency IN ('weekly','biweekly','semimonthly','monthly','quarterly','yearly')),
  next_date   TEXT NOT NULL,                -- YYYY-MM-DD of the next reminder
  anchor_day  INTEGER NOT NULL,             -- day of month it was set for, so the 31st survives short months
  end_date    TEXT,                         -- last allowed date (inclusive), NULL = no end
  active      INTEGER NOT NULL DEFAULT 1,
  quicken_pk  INTEGER,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_schedules_next ON schedules(active, next_date);

-- Monthly budget per category: a fixed amount that applies to every month.
CREATE TABLE IF NOT EXISTS budgets (
  category_id INTEGER PRIMARY KEY REFERENCES categories(id) ON DELETE CASCADE,
  amount      INTEGER NOT NULL CHECK (amount > 0),  -- cents per month, same every month (no rollover)
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One row per finished reconciliation (statement), newest last.
CREATE TABLE IF NOT EXISTS reconciliations (
  id              INTEGER PRIMARY KEY,
  account_id      INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  statement_date  TEXT NOT NULL,              -- YYYY-MM-DD, the statement's ending date
  ending_balance  INTEGER NOT NULL,           -- cents, as the account shows it (credit cards negative)
  adjustment_id   INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
  reconciled_count INTEGER NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reconciliations_account ON reconciliations(account_id, statement_date);
