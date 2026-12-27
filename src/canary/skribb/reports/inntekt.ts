/**
 * MRR and how it moved, paying accounts, trials and the billing stream (`Ops.inntekt`).
 * Skribb's answer as its `Ops` entrypoint sends it. Optional fields are missing from an older Skribb.
 */
import type { Area } from "./area.ts";

export type PlanLine = { plan: string; name: string; monthlyCount: number; yearlyCount: number; mrrOre: number; trialCount: number; grantCount: number };

export type Mrr = {
  plans: PlanLine[];
  domains: { payingCount: number; includedCount: number; mrrOre: number };
  totalMrrOre: number;
  addonCount: number;
  addonMrrOre: number;
  /** Publications on a plan an operator granted (no Stripe subscription). */
  grantCount: number;
  /** The same grants, counted in accounts. */
  grantedAccountCount: number;
  /** Rows left out because the account is deleted and awaiting purge. */
  deletedWriterCount: number;
  subscriberCount: number;
  trialCount: number;
  /** The account package (Mer for every publication), inside the Mer line already. Older Skribb: absent. */
  accountPackages?: { count: number; extraPublications: number; mrrOre: number };
};

export type MovementKind = "new" | "reactivation" | "expansion" | "contraction" | "churn";

export type MovementTotals = { kinds: Record<MovementKind, { count: number; ore: number }>; netOre: number };

export type LedgerMovement = { writerId: string; at: string; kind: MovementKind; fromOre: number; toOre: number; name: string | null; handle: string | null };

export type LedgerMonth = { month: string; totals: MovementTotals; endOre: number };

export type MrrLedger = {
  startedAt: string;
  backfilledFromStripe: boolean;
  historyFrom: string | null;
  lastRunAt: string;
  window: MovementTotals;
  before: MovementTotals;
  /** Twelve months, oldest first, ending with this one. */
  months: LedgerMonth[];
  /** The window's movements, newest first. */
  recent: LedgerMovement[];
};

export type PayingAccount = { writerId: string; name: string; handle: string; email: string; mrrOre: number; parts: { label: string; mrrOre: number }[]; since: string | null };

export type TrialCohort = { month: string; started: number; converted: number; onTrial: number; lapsed: number };

export type EndingTrial = { writerId: string; name: string; handle: string; plan: string; endsAt: string };

export type Trials = { cohorts: TrialCohort[]; ending: EndingTrial[]; endingDays: number };

export type Billing = {
  /** Net revenue (øre) across applied charge and refund events. */
  revenueOre: number;
  health: { applied: number; replay: number; deferred: number; error: number };
  kinds: { kind: string; scope: string; count: number; revenueOre: number }[];
  totalEvents: number;
};

export type Inntekt = {
  at: string;
  windowHours: number;
  configured: boolean;
  mrr: Area<Mrr>;
  trend: number[] | null;
  billing: Area<Billing> | null;
  /** The drilldowns. Absent from a Skribb deployed before them; ledger data null before its first night. */
  ledger?: Area<MrrLedger | null>;
  accounts?: Area<PayingAccount[]>;
  trials?: Area<Trials>;
};
