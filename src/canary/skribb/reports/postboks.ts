/**
 * Skribb's mailbox (`Ops.postboks`): mail to its own addresses and from the hub, reports from readers,
 * and applications for a reserved address. One box at a time, read when it's opened and kept nowhere.
 */
import type { Area } from "./area.ts";

export type Reply = { id: string; body: string; fromLocalPart: string; createdAt: string };

/** Where a message written in the hub came from. The ids are null once the account or site is gone. */
export type HubContext = { writerId: string | null; publicationId: string | null; subdomain: string | null; fromPath: string | null; plans: string | null; paying: boolean };

export type Message = {
  id: string;
  /** `studio` is studio@skribb.no. */
  toLocalPart: string;
  fromAddress: string;
  subject: string;
  body: string;
  /** `failed` when the copy to the operator's own mail didn't go, so this is the only one. */
  forwardOutcome: string;
  readAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  /** A bounce or no-reply address: nobody would read an answer. */
  machineSender: boolean;
  hub?: HubContext | null;
  replies: Reply[];
};

export type Report = { id: string; url: string; category: string; note: string | null; reporterEmail: string | null; status: string; createdAt: string };

export type Application = {
  id: string;
  handle: string;
  writerId: string;
  reason: string;
  status: string;
  feeOre: number;
  paidAt: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
  claimExpiresAt: string | null;
  createdAt: string;
  writerEmail: string;
  writerName: string | null;
  publicationTitle: string;
  publicationSubdomain: string;
  /** Granted, but the time to pay or switch has run out. */
  lapsed: boolean;
};

/** The boxes as commands name them, and as Skribb does. */
export const BOXES = [
  { id: "inbox", label: "Inbox", vis: "innboks" },
  { id: "archive", label: "Archive", vis: "arkiv" },
  { id: "reports", label: "Reports", vis: "rapporter" },
  { id: "addresses", label: "Reserved addresses", vis: "adresser" },
] as const;
export type Box = (typeof BOXES)[number]["id"];

export type Mailbox = {
  at: string;
  vis: string;
  counts: Area<{ unread: number; openReports: number; pendingHandles: number }>;
  /** Only the box asked for is read; the others are null. */
  mail: Area<Message[]> | null;
  reports: Area<{ open: Report[]; closed: Report[] }> | null;
  handles: Area<{ pending: Application[]; decided: Application[] }> | null;
  categories: { key: string; label: string }[];
  feeOre: number;
  grantWindowDays: number;
  maxReplyChars: number;
  maxNoteChars: number;
};

export function parseMailbox(raw: unknown): Mailbox {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (r.ok === false) throw new Error(typeof r.error === "string" ? r.error : "Skribb rejected the request.");
  if (typeof r.at !== "string" || typeof r.vis !== "string") throw new Error("Skribb answered with something else.");
  return { ...(raw as Mailbox), categories: Array.isArray(r.categories) ? (r.categories as Mailbox["categories"]) : [] };
}
