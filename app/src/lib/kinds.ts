import { t } from "./i18n";
import type { AccountKind } from "./types";

export const KIND_OPTIONS: { value: AccountKind; label: string }[] = [
  { value: "bank", label: t.kind_bank },
  { value: "cash", label: t.kind_cash },
  { value: "credit", label: t.kind_credit },
  { value: "investment", label: t.kind_investment },
  { value: "asset", label: t.kind_asset },
  { value: "liability", label: t.kind_liability },
];

export const kindLabel = (k: AccountKind) => KIND_OPTIONS.find((o) => o.value === k)?.label ?? k;
