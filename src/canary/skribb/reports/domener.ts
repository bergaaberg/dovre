/**
 * The registrar: orders, renewals, transfers and every name (`Ops.domener`).
 * Skribb's answer as its `Ops` entrypoint sends it. Optional fields are missing from an older Skribb.
 */
import type { Area } from "./area.ts";

export type StuckOrder = {
  id: string;
  displayDomain: string;
  /** paid | registering | held (the money stays put until someone looks) */
  status: string;
  attempts: number;
  lastError: string | null;
  nextAttemptAt: string | null;
  createdAt: string;
};

export type RenewalDue = { domain: string; displayDomain: string; expiresAt: string; autoRenew: boolean };

/** Paid for, not extended at the registry. `dueAt: null`: the retries are spent. */
export type StuckRenewal = { domain: string; displayDomain: string; expiresAt: string; attempts: number; lastError: string | null; dueAt: string | null };

/** `state`: failing while Stripe retries, given_up once it has stopped. */
export type PaymentTrouble = { domain: string; displayDomain: string; expiresAt: string; state: string; since: string | null };

export type DnssecTrouble = { domain: string; displayDomain: string; lastError: string };

export type RegistryFailure = { kind: string; code: string | null; detail: string | null; createdAt: string };

export type DomainDrift = {
  activeDomains: number;
  ordersInFlight: number;
  ordersLate: number;
  registered7d: number;
  failed7d: number;
  refunded7d: number;
  stuckOrders: StuckOrder[];
  renewalsDue: RenewalDue[];
  /** Past their expiry and still marked active. */
  overdue: RenewalDue[];
  stuckRenewals: StuckRenewal[];
  paymentTrouble: PaymentTrouble[];
  /** Hosted, active, no DS at the registry yet; most are minutes from delegation. */
  dnssecUnsigned: number;
  dnssecTrouble: DnssecTrouble[];
  failures: RegistryFailure[];
  lastRegistryContactAt: string | null;
  registryConfigured: boolean;
};

export type PlatformDomain = {
  domain: string;
  displayDomain: string;
  expiresAt: string;
  daysLeft: number | null;
  renewalDueAt: string | null;
  renewalAttempts: number;
  renewalLastError: string | null;
  /** The platform queue should have taken it and hasn't. */
  overdueForQueue: boolean;
};

export type TransferRow = {
  id: string;
  displayDomain: string;
  status: string;
  credentialKind: string | null;
  credentialAttempts: number;
  attempts: number;
  lastError: string | null;
  tokenRequestedAt: string | null;
  writerEmail: string;
  updatedAt: string;
  createdAt: string;
  idleHours: number;
};

export type TransferDrift = { waitingOnCustomer: TransferRow[]; waitingOnUs: TransferRow[]; failed: TransferRow[]; settled: TransferRow[] };

/** One window's movement. `lost`: customer names that left us (expired, quarantined, moved out, deleted). */
export type DomainPace = { registered: number; transferredIn: number; lost: number };

/** signed: DS at the registry. waiting: hosted, not signed yet. failing: the last push failed. external: not our DNS. */
export type DnssecState = "signed" | "waiting" | "failing" | "external";

export type PortfolioDomain = {
  domain: string;
  displayDomain: string;
  status: string;
  registeredAt: string;
  expiresAt: string;
  autoRenew: boolean;
  /** One of Skribb's own names. */
  platform: boolean;
  /** Rides a plan's inclusion, so renews at kr 0. */
  included: boolean;
  writerEmail: string;
  /** `sub:<subdomain>` when it serves a publication, else dns | none | redirect, else null (undecided). */
  use: string | null;
  redirectTo: string | null;
  dnssec: DnssecState;
  paymentState: string | null;
  renewalLastError: string | null;
};

export type DomainPortfolio = { days: number; pace: DomainPace; before: DomainPace; priceOre: number; domains: PortfolioDomain[]; truncated: boolean };

export type Domener = {
  at: string;
  drift: Area<DomainDrift>;
  platform: Area<PlatformDomain[]>;
  transfers: Area<TransferDrift>;
  /** Absent from a skribb-web older than the portfolio. */
  portfolio?: Area<DomainPortfolio>;
  staleOnUsHours: number;
};
