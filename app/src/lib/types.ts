// Shapes returned by the KakawDex server. All amounts are integer cents.

export type AccountKind = "bank" | "cash" | "credit" | "asset" | "liability" | "investment";
export type Status = "uncleared" | "cleared" | "reconciled";

export interface Account {
  id: number;
  name: string;
  kind: AccountKind;
  active: boolean;
  notes: string | null;
  sort_order: number;
  cash_balance: number;
  future_amount: number;
  holdings_value: number;
  balance: number;
  transaction_count: number;
  /** where this card's cashback/rewards balance is tracked */
  rewards_account_id: number | null;
}

export interface Category {
  id: number;
  name: string;
  parent_id: number | null;
  type: "income" | "expense" | "transfer";
  active: boolean;
  path: string;
  usage_count: number;
}

export interface Payee {
  id: number;
  name: string;
  usage_count: number;
  last_used: string | null;
  last_amount: number | null;
  last_category_id: number | null;
  last_category: string | null;
  last_transfer_account_id: number | null;
}

export interface RegisterRow {
  /** share of the transaction in the filtered category (only with a category filter) */
  category_amount?: number | null;
  id: number;
  account_id: number;
  account_name: string;
  date: string;
  amount: number;
  payee: string | null;
  memo: string | null;
  check_number: string | null;
  status: Status;
  is_investment: boolean;
  running_balance: number | null;
  split_count: number;
  category_label: string | null;
}

export interface Split {
  id?: number;
  amount: number;
  category_id: number | null;
  transfer_account_id: number | null;
  transfer_account_name?: string | null;
  linked_transaction_id?: number | null;
  category?: string | null;
  memo: string | null;
}

export interface Transaction {
  id: number;
  account_id: number;
  account_name: string;
  date: string;
  amount: number;
  payee: string | null;
  memo: string | null;
  check_number: string | null;
  status: Status;
  is_investment: boolean;
  security: string | null;
  units: number | null;
  client_id: string | null;
  splits: Split[];
}

export interface TransactionInput {
  account_id: number;
  date: string;
  payee?: string | null;
  memo?: string | null;
  check_number?: string | null;
  status?: Status;
  client_id?: string;
  splits: Omit<Split, "id" | "transfer_account_name" | "linked_transaction_id" | "category">[];
}

export interface SpendingReport {
  from: string;
  to: string;
  total: number;
  items: { category_id: number; category: string; total: number; transaction_count: number }[];
}
export interface CashflowReport {
  from: string;
  to: string;
  totals: { income: number; expenses: number; net: number };
  months: { month: string; income: number; expenses: number; net: number; uncategorized: number }[];
}
export interface NetWorthReport {
  from: string;
  to: string;
  points: { month: string; date: string; assets: number; liabilities: number; net_worth: number; holdings_estimated: boolean }[];
}

export type Frequency = "weekly" | "biweekly" | "semimonthly" | "monthly" | "quarterly" | "yearly";

export interface Schedule {
  id: number;
  account_id: number;
  account_name: string;
  payee: string | null;
  memo: string | null;
  amount: number;
  splits: Split[];
  category_label: string | null;
  frequency: Frequency;
  next_date: string;
  end_date: string | null;
  active: boolean;
  days_until: number;
  status: "overdue" | "due" | "upcoming" | "finished";
}

export interface BudgetItem {
  category_id: number;
  category: string;
  type: "expense" | "income";
  budget: number;
  actual: number;
  remaining: number;
  avg_3m: number;
}

export interface BudgetMonth {
  month: string;
  from: string;
  to: string;
  days_in_month: number;
  day: number;
  totals: Record<"expense" | "income", { budget: number; actual: number; unbudgeted: number }>;
  items: BudgetItem[];
  unbudgeted: { category_id: number; category: string; type: "expense" | "income"; actual: number; avg_3m: number }[];
}

export interface CategorySuggestion {
  category_id: number | null;
  transfer_account_id: number | null;
  label: string;
  confidence: "high" | "medium";
  evidence: number;
}

export interface UncategorizedItem {
  id: number;
  account_id: number;
  account_name: string;
  date: string;
  amount: number;
  payee: string | null;
  memo: string | null;
  status: string;
  split_count: number;
  suggestion: CategorySuggestion | null;
}

export interface BudgetLine {
  month: string;
  from: string;
  to: string;
  category_id: number;
  category: string;
  type: "expense" | "income";
  budget: number | null;
  actual: number;
  remaining: number | null;
  parts: { category_id: number; category: string; actual: number; own_budget: null }[];
  sub_budgets: { category_id: number; category: string; actual: number; own_budget: number }[];
  transactions: { id: number; date: string; account_name: string; payee: string | null; memo: string | null; amount: number; category_id: number; category: string; split_count: number }[];
  months: { month: string; actual: number }[];
}

export interface BalancesReport {
  from: string;
  to: string;
  months: string[];
  holdings_estimated: boolean[];
  accounts: { id: number; name: string; kind: AccountKind; active: boolean; balances: number[] }[];
}

// --- custom (saved) reports ---------------------------------------------------------

export type RangePreset =
  | "this_month"
  | "last_month"
  | "this_quarter"
  | "last_quarter"
  | "ytd"
  | "last_year"
  | "last_12_months"
  | "all"
  | "custom";
export interface RangeDef {
  preset: RangePreset;
  from?: string;
  to?: string;
}
export interface CustomReportDefinition {
  kind: "summary" | "comparison" | "transactions";
  group_by: "category" | "payee";
  interval: "none" | "month" | "quarter" | "year";
  range: RangeDef;
  range2?: RangeDef;
  exclude_accounts: number[];
  include_hidden: boolean;
  /** Id 0 stands for "no category". */
  categories: { mode: "include" | "exclude"; ids: number[] } | null;
  payees: number[] | null;
  sort: "name" | "amount" | "date" | "account";
}
export interface SavedReport {
  id: number;
  name: string;
  definition: CustomReportDefinition;
  source: string | null;
  updated_at: string;
}
export interface ReportColumn {
  key: string;
  from: string;
  to: string;
}
export interface ReportRow {
  id: number | null;
  name: string;
  values: number[];
  total: number;
}
export interface ReportSection {
  key: "income" | "expense" | "uncategorized";
  rows: ReportRow[];
  totals: number[];
  total: number;
}
export interface ReportLine {
  transaction_id: number;
  split_id: number;
  date: string;
  account_id: number;
  account: string;
  payee_id: number | null;
  payee: string | null;
  category_id: number | null;
  category: string | null;
  memo: string | null;
  amount: number;
}
export type CustomReportResult =
  | {
      kind: "summary" | "comparison";
      range: { from: string; to: string };
      columns: ReportColumn[];
      sections: ReportSection[];
      net: { values: number[]; total: number };
    }
  | {
      kind: "transactions";
      range: { from: string; to: string };
      groups: { key: string; name: string; lines: ReportLine[]; total: number }[];
      total: number;
      count: number;
      truncated: boolean;
    };
