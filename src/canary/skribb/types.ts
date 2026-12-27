/**
 * Domain types, settings schema and write kinds for the
 * hosted-only Skribb canary ops pack (#691).
 */
import type { SettingField } from "../hosted.ts";

export const SKRIBB_TABS = [
  { id: "overview", label: "Overview" },
  { id: "live", label: "Live" },
  { id: "health", label: "Health" },
  { id: "status", label: "Status" },
  { id: "accounts", label: "Accounts" },
  { id: "revenue", label: "Revenue" },
  { id: "growth", label: "Growth" },
  { id: "visibility", label: "Visibility" },
  { id: "domains", label: "Domains" },
  { id: "email", label: "Email" },
  { id: "mailbox", label: "Mailbox" },
  { id: "ai", label: "AI" },
] as const;
export type SkribbTab = (typeof SKRIBB_TABS)[number]["id"];

/** What an account is, from what it has made and bought (dovre-home#123). */
export const ACCOUNT_TYPES = [
  { id: "domain-only", label: "Domain-only" },
  { id: "website", label: "Website" },
  { id: "shop", label: "Shop" },
  { id: "newsletter", label: "Newsletter" },
  { id: "publication", label: "Publication" },
  { id: "bare", label: "Nothing yet" },
  { id: "house", label: "Skribb's own" },
] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number]["id"];

export const ACCOUNT_VIEWS = [
  { id: "new", label: "New" },
  { id: "active", label: "Active" },
  { id: "quiet", label: "Quiet" },
  { id: "paying", label: "Paying" },
] as const;
export type AccountView = (typeof ACCOUNT_VIEWS)[number]["id"];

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
  toggleAccount: "skribb.account.toggle",
  restoreAccount: "skribb.account.restore",
  setPlan: "skribb.plan.set",
  unblockEmail: "skribb.email.unblock",
  replyMail: "skribb.mail.reply",
  markRead: "skribb.mail.read",
  archiveMail: "skribb.mail.archive",
  moveReport: "skribb.report.move",
  grantAddress: "skribb.address.grant",
  declineAddress: "skribb.address.decline",
  publishIncident: "skribb.incident.publish",
  updateIncident: "skribb.incident.update",
  resolveIncident: "skribb.incident.resolve",
  reopenIncident: "skribb.incident.reopen",
  deleteIncident: "skribb.incident.delete",
  moveBrief: "skribb.brief.move",
} as const;

export const SKRIBB_DEFAULT_CLICKS: Readonly<Record<string, "once" | "twice">> = {
  [SKRIBB_WRITE_KINDS.toggleAccount]: "twice",
  [SKRIBB_WRITE_KINDS.restoreAccount]: "twice",
  [SKRIBB_WRITE_KINDS.setPlan]: "twice",
  [SKRIBB_WRITE_KINDS.unblockEmail]: "twice",
  // These send mail to somebody. Reading, archiving and moving a report can be undone, so they take one click.
  [SKRIBB_WRITE_KINDS.replyMail]: "twice",
  [SKRIBB_WRITE_KINDS.grantAddress]: "twice",
  [SKRIBB_WRITE_KINDS.declineAddress]: "twice",
  // Everyone can read these on status.skribb.no within the minute.
  [SKRIBB_WRITE_KINDS.publishIncident]: "twice",
  [SKRIBB_WRITE_KINDS.updateIncident]: "twice",
  [SKRIBB_WRITE_KINDS.resolveIncident]: "twice",
  [SKRIBB_WRITE_KINDS.reopenIncident]: "twice",
  [SKRIBB_WRITE_KINDS.deleteIncident]: "twice",
};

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
