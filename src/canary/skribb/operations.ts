/** The commands the Skribb pack answers to. */
import type { OperationSpec } from "../operations.ts";
import { EMAIL_WINDOWS } from "./reports/epost.ts";
import { BRIEF_LISTS } from "./reports/ki.ts";
import { VISIBILITY_DAYS } from "./reports/synlighet.ts";
import { BOXES } from "./reports/postboks.ts";
import { ACCOUNT_TYPES, ACCOUNT_VIEWS, SKRIBB_TABS } from "./types.ts";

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
    id: "skribb.live",
    command: "packs skribb live",
    title: "Skribb live",
    summary: "Arrivals, wizards and new accounts on skribb.no as they happen",
    pack: "skribb",
    params: [
      { name: "window", kind: "enum", flag: "--window", optional: true, values: ["1h", "3h"], help: "1h or 3h" },
      { name: "show", kind: "enum", flag: "--show", optional: true, values: ["moments", "everything"], help: "Key moments or everything" },
      { name: "visits", kind: "enum", flag: "--visits", optional: true, values: ["outside", "all"], help: "All counts Skribb's own visits too" },
    ],
  },
  {
    id: "skribb.visibility",
    command: "packs skribb visibility",
    title: "Skribb visibility",
    summary: "What Google shows skribb.no for, and which answer engines and crawlers fetch it",
    pack: "skribb",
    params: [
      { name: "days", kind: "enum", flag: "--days", optional: true, values: [...VISIBILITY_DAYS], help: VISIBILITY_DAYS.join(", ") },
      { name: "page", kind: "token", flag: "--page", optional: true, help: "A page on skribb.no with dots for slashes, such as guider.frakt" },
    ],
  },
  {
    id: "skribb.briefs",
    command: "packs skribb briefs",
    title: "Skribb image briefs",
    summary: "The images autocontent's posts wait for",
    pack: "skribb",
    params: [{ name: "list", kind: "enum", values: BRIEF_LISTS.map((l) => l.id), help: BRIEF_LISTS.map((l) => l.id).join(", ") }],
  },
  {
    id: "skribb.brief",
    command: "packs skribb brief",
    title: "Skribb image brief",
    summary: "Open one image brief, with its prompt",
    pack: "skribb",
    params: [{ name: "id", kind: "token", help: "Its ID, from the list of briefs" }],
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
