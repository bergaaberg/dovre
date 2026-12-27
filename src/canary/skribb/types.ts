/**
 * Domain types, settings schema, write kinds, and typed operations for the
 * hosted-only Skribb canary ops pack (#691).
 */
import type { SettingField } from "../hosted.ts";
import type { OperationSpec } from "../operations.ts";
import { EMAIL_WINDOWS } from "./reports/epost.ts";
import { BOXES } from "./reports/postboks.ts";

export const SKRIBB_TABS = [
  { id: "overview", label: "Overview" },
  { id: "health", label: "Health" },
  { id: "status", label: "Status" },
  { id: "accounts", label: "Accounts" },
  { id: "revenue", label: "Revenue" },
  { id: "growth", label: "Growth" },
  { id: "domains", label: "Domains" },
  { id: "email", label: "Email" },
  { id: "mailbox", label: "Mailbox" },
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

export const SKRIBB_OPERATIONS: readonly OperationSpec[] = [
  {
    id: "skribb.tab",
    command: "packs skribb tab",
    title: "Skribb tab",
    summary: "Open a Skribb operations tab",
    pack: "skribb",
    params: [
      { name: "tab", kind: "enum", values: SKRIBB_TABS.map((t) => t.id), help: SKRIBB_TABS.map((t) => t.id).join(", ") },
    ],
  },
  {
    id: "skribb.accounts",
    command: "packs skribb accounts",
    title: "Skribb accounts",
    summary: "List Skribb accounts by type and activity",
    pack: "skribb",
    params: [
      { name: "type", kind: "enum", flag: "--type", optional: true, values: ACCOUNT_TYPES.map((t) => t.id), help: "Account type" },
      { name: "view", kind: "enum", flag: "--view", optional: true, values: ACCOUNT_VIEWS.map((v) => v.id), help: "New, active, quiet or paying" },
    ],
  },
  {
    id: "skribb.customer",
    command: "packs skribb customer",
    title: "Skribb customer",
    summary: "Look up anyone at Skribb, readers too, by email address, handle or publication",
    pack: "skribb",
    params: [{ name: "who", kind: "address", help: "Email address, handle or publication" }],
  },
  {
    id: "skribb.email",
    command: "packs skribb email",
    title: "Skribb email",
    summary: "How Skribb's mail gets delivered, blocked addresses, and mail that came in",
    pack: "skribb",
    params: [{ name: "window", kind: "enum", values: EMAIL_WINDOWS.map((w) => w.id), help: EMAIL_WINDOWS.map((w) => w.id).join(", ") }],
  },
  {
    id: "skribb.samples",
    command: "packs skribb samples",
    title: "Every mail Skribb sends",
    summary: "The mails Skribb sends, written from made-up facts",
    pack: "skribb",
    params: [],
  },
  {
    id: "skribb.sample",
    command: "packs skribb sample",
    title: "Skribb mail",
    summary: "Read one of the mails Skribb sends",
    pack: "skribb",
    params: [
      { name: "id", kind: "token", help: "Its ID, from the list of mails" },
      { name: "example", kind: "token", flag: "--example", optional: true, help: "Which made-up facts it's written from" },
    ],
  },
  {
    id: "skribb.mailbox",
    command: "packs skribb mailbox",
    title: "Skribb mailbox",
    summary: "Mail to Skribb, reports from readers, and applications for a reserved address",
    pack: "skribb",
    params: [{ name: "box", kind: "enum", values: BOXES.map((b) => b.id), help: BOXES.map((b) => b.id).join(", ") }],
  },
  ...(["message", "report", "application"] as const).map((what): OperationSpec => ({
    id: `skribb.${what}`,
    command: `packs skribb ${what}`,
    title: `Skribb ${what}`,
    summary: `Open one ${what} from Skribb's mailbox`,
    pack: "skribb",
    params: [{ name: "id", kind: "token", help: "Its ID, from the mailbox" }],
  })),
  {
    id: "skribb.incident",
    command: "packs skribb incident",
    title: "Skribb incident",
    summary: "Open one incident from Skribb's public status page",
    pack: "skribb",
    params: [{ name: "id", kind: "token", help: "Its ID, from the Status tab" }],
  },
  {
    id: "skribb.announce",
    command: "packs skribb announce",
    title: "New Skribb incident",
    summary: "Write an incident for Skribb's public status page (browser confirmation)",
    pack: "skribb",
    params: [],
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
