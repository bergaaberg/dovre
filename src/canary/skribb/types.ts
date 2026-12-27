/**
 * Domain types, settings schema, write kinds, and typed operations for the
 * hosted-only Skribb canary ops pack (#691).
 */
import type { SettingField } from "../hosted.ts";
import type { OperationSpec } from "../operations.ts";

export type SkribbTab = "overview" | "health" | "accounts" | "revenue" | "growth";

export const SKRIBB_TABS: readonly { id: SkribbTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "health", label: "Health" },
  { id: "accounts", label: "Accounts" },
  { id: "revenue", label: "Revenue" },
  { id: "growth", label: "Growth" },
];

export type SkribbArchetype = "active-writer" | "domain-only" | "trial" | "dormant";

export type SkribbStartupFailure = {
  id: string;
  domain: string;
  step: string;
  tries: number;
  error: string;
  at: string;
};

export type SkribbJob = {
  name: string;
  state: "ok" | "late" | "failing";
  lastOk: string;
  note?: string;
};

export type SkribbAccount = {
  id: string;
  handle: string;
  email: string;
  archetype: SkribbArchetype;
  status: "active" | "paused";
  plan: "free" | "paid";
  posts: number;
  domain?: string;
  updatedAt: string;
};

export type SkribbSeries = {
  labels: string[];
  values: number[];
};

export type SkribbSignupBreakdown = {
  labels: string[];
  activeWriters: number[];
  domainOnly: number[];
  trials: number[];
};

export type SkribbSnapshot = {
  generatedAt: string;
  requests24h: number;
  errorRatePct: number;
  checksFailing: number;
  checksTotal: number;
  mrrNok: number;
  mrrDeltaPct: number;
  startups: SkribbStartupFailure[];
  jobs: SkribbJob[];
  accounts: SkribbAccount[];
  requestTrend: SkribbSeries;
  revenueMonths: SkribbSeries;
  signups: SkribbSignupBreakdown;
};

export const SKRIBB_SETTINGS: readonly SettingField[] = [
  {
    key: "OPS_JOBS",
    label: "Ops jobs",
    description: "Comma-separated job names monitored on the Health tab.",
    defaultValue: "reconcile-stripe,account-hard-delete,reader-digest-weekly",
  },
  {
    key: "SKRIBB_OPS_SECRET",
    label: "Ops secret",
    description: "Optional bearer token sent to the SKRIBB service binding.",
    secret: true,
  },
];

export const SKRIBB_WRITE_KINDS = {
  retryStartup: "skribb.startup.retry",
  toggleAccount: "skribb.account.toggle",
  resendInvite: "skribb.account.invite",
} as const;

export const SKRIBB_DEFAULT_CLICKS: Readonly<Record<string, "once" | "twice">> = {
  [SKRIBB_WRITE_KINDS.retryStartup]: "twice",
  [SKRIBB_WRITE_KINDS.toggleAccount]: "twice",
  [SKRIBB_WRITE_KINDS.resendInvite]: "twice",
};

export const SKRIBB_OPERATIONS: readonly OperationSpec[] = [
  {
    id: "skribb.tab",
    command: "packs skribb tab",
    title: "Skribb tab",
    summary: "Open a Skribb operations tab",
    pack: "skribb",
    params: [
      {
        name: "tab",
        kind: "enum",
        values: SKRIBB_TABS.map((t) => t.id),
        help: "overview, health, accounts, revenue, or growth",
      },
    ],
  },
  {
    id: "skribb.retry-startup",
    command: "packs skribb retry-startup",
    title: "Retry Skribb startup",
    summary: "Retry a stopped publication startup (browser confirmation)",
    pack: "skribb",
    mutates: true,
    params: [{ name: "id", kind: "id", help: "Startup ID" }],
  },
  {
    id: "skribb.toggle-account",
    command: "packs skribb toggle-account",
    title: "Toggle Skribb account",
    summary: "Pause or resume a Skribb account (browser confirmation)",
    pack: "skribb",
    mutates: true,
    params: [{ name: "id", kind: "id", help: "Account ID" }],
  },
  {
    id: "skribb.resend-invite",
    command: "packs skribb resend-invite",
    title: "Resend Skribb invite",
    summary: "Resend login invite to a Skribb account (browser confirmation)",
    pack: "skribb",
    mutates: true,
    params: [{ name: "id", kind: "id", help: "Account ID" }],
  },
];

const CONTROL_RE = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;
const TAG_RE = /<\/?[a-zA-Z!][^>]*>/g;
const BAD_SCHEME_RE = /\b(?:javascript|data|vbscript)\s*:/gi;

/** Strip control chars, raw tags, and unsafe schemes so remote ops data stays safe for block validation. */
export function sanitizeOpsText(raw: string | undefined, max = 120, fallback = "—"): string {
  const cleaned = (raw ?? "")
    .replace(CONTROL_RE, " ")
    .replace(TAG_RE, "")
    .replace(/\bstyle\s*=/gi, "")
    .replace(BAD_SCHEME_RE, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned ? cleaned.slice(0, max) : fallback;
}

export function safeOpsId(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "item";
}
