/**
 * Whether the platform itself works: failures, queues, jobs, Workers, logins, startup and checks (`Ops.helse`).
 * Skribb's answer as its `Ops` entrypoint sends it. Optional fields are missing from an older Skribb.
 */
import type { Area } from "./area.ts";

export type WebhookFailure = { event: string; url: string; title: string; subdomain: string; attempts: number; lastStatusCode: number | null; lastError: string | null; createdAt: string };

export type ErrorFeed = {
  webhookFailures: WebhookFailure[];
  transferFailures: { displayDomain: string; writerEmail: string; attempts: number; credentialAttempts: number; error: string; updatedAt: string }[];
  stripeApplyFailures: { provider: string; eventId: string; failCount: number; lastError: string | null; lastFailedAt: string }[];
  paymentReconcile: { id: string; provider: string; providerPaymentId: string; amountOre: number; attempts: number; deadLetteredAt: string | null; lastError: string | null; paidAt: string }[];
  payoutReconcile: { id: string; providerPayoutId: string; writerId: string; netOre: number; attempts: number; lastError: string | null; createdAt: string }[];
  provisioningFailures: { handle: string; hostname: string; step: string; error: string; attempts: number; updatedAt: string }[];
};

type Publication = { title: string; subdomain: string };

export type EndpointProblem = Publication & { url: string; detail: string };

export type Backlogs = {
  webhookDueBacklog: number;
  webhookFailed7d: number;
  disabledEndpoints: EndpointProblem[];
  failingEndpoints: EndpointProblem[];
  quotaPressure: (Publication & { used: number; allowance: number; hardCeiling: number; blocked: boolean })[];
  apiStuckCount: number;
  apiStuckKeys: (Publication & { keyName: string })[];
  standingJobs: { job: string; value: number; detail: string | null; since: string | null; label: string; means: string; standingHours: number }[];
};

export type JobState = "feiler" | "aldri" | "sen" | "ukjent" | "ok";

export type Job = {
  job: string;
  okCount: number;
  errorCount: number;
  lastOkAt: string | null;
  lastErrorAt: string | null;
  avgOkMs: number;
  expected: { job: string; maxAgeMin: number | null; errorAlertAt: number } | null;
  state: JobState;
};

export type Script = {
  script: string;
  scope: string;
  requests: number;
  errors: number;
  errorRate: number;
  avgCpuMs: number;
  maxCpuMs: number;
  p50WallMs: number;
  p95WallMs: number;
  p99WallMs: number;
  /** An error rate worth flagging (Skribb's anomaly.ts). */
  flagged: boolean;
};

export type Totals = { requests: number; errors: number; errorRate: number };

export type Fleet = { scripts: Script[]; errors: { script: string; error: string; count: number }[]; totals: Totals };

export type Auth = {
  funnels: { method: string; requested: number; verified: number; failed: number }[];
  reasons: { method: string; reason: string; count: number }[];
  totals: { verified: number; failed: number; successRate: number };
  /** New accounts by e-mailed code (OT-01): asked, sent again, verified, and why the rest stopped. Absent from an older Skribb. */
  signup?: { requested: number; resent: number; verified: number; failed: { reason: string; count: number }[] };
};

export type Provisioning = {
  summary: { buckets: { outcome: string; count: number; houseCount: number }[]; total: number; successRate: number; successAvgAgeMs: number; successMaxAgeMs: number };
  failures: { step: string; error: string; count: number }[];
};

/** Visitors' browser errors on skribb.no and the hub (Skribb's client-error.ts): scrubbed, no ids. */
export type BrowserErrors = {
  total: number;
  routes: number;
  top: { route: string; name: string; message: string; kind: string; count: number; lastAt: string }[];
};

/** Hub /api/ routes ranked by 4xx/5xx share (Skribb's hub-route-metrics.ts). */
export type HubRoutes = {
  calls: number;
  turnedBack: number;
  failed: number;
  top: { route: string; calls: number; turnedBack: number; failed: number; share: number; statuses: { status: string; count: number }[] }[];
};

export type Check = {
  id: string;
  title: string;
  compares: string;
  detailHref: string | null;
  result: { ok: boolean; checked: number; failed: number; detail: string; ranAt: string } | null;
};

export type Logged = { action: string; actorId: string; actorEmail: string | null; targetLabel: string | null; outcome: string; detail: string | null; createdAt: string; phrase: string; target: string | null };

export type Replica = { primaryMs: number; sessionMs: number; servedByPrimary: boolean | null; servedByRegion: string | null; rows: number };

export type Helse = {
  at: string;
  windowHours: number;
  cronHours: number;
  /** False when skribb-web has no CF_API_TOKEN: jobs, trend, fleet, auth and provisioning are null. */
  configured: boolean;
  standing: number;
  feed: Area<ErrorFeed>;
  backlogs: Area<Backlogs>;
  jobsNeeding: number;
  jobs: Area<Job[]> | null;
  trend: number[] | null;
  fleet: Area<Fleet> | null;
  auth: Area<Auth> | null;
  provisioning: Area<Provisioning> | null;
  /** Absent from a Skribb that predates it (TL-01); null when not configured. */
  browser?: Area<BrowserErrors> | null;
  /** Absent from a Skribb that predates it (TL-02); null when not configured. */
  hubRoutes?: Area<HubRoutes> | null;
  integrity: Check[];
  operatorLog: Logged[];
  replica: Area<Replica> | null;
};
