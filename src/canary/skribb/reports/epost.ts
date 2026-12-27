/**
 * Skribb's email (`Ops.epost`, ops-epost.ts in Skribb): how the platform's mail gets delivered, the
 * addresses it no longer sends to, and what email-inbound received. And every mail the hub sends, as
 * a sample from made-up facts (`Ops.eposter`, ops-eposter.ts). The contracts are copied from there.
 */
import type { Area } from "./area.ts";

export type DeliveryGroup = {
  key: string;
  sent: number;
  retried: number;
  /** Gave up: retries exhausted, or a permanent error. Once per mail. */
  dead: number;
  /** Skipped before sending: the address is on the blocked list. */
  suppressed: number;
  /** Held for the daily quota and queued again. */
  deferred: number;
  /** An outcome Skribb's reader doesn't know. */
  other: number;
  avgLatencyMs: number;
  /** Skribb's flag: 10 % or more retried, over 10 attempts or more. */
  flagged: boolean;
};

export type Delivery = {
  totals: { sent: number; retried: number; dead: number; suppressed: number; deferred: number; other: number };
  byKind: DeliveryGroup[];
  byTenant: DeliveryGroup[];
  byProvider: DeliveryGroup[];
  errors: { kind: string; error: string; count: number }[];
  /** Per way out; the cost leaves out what Cloudflare includes each month. */
  byVia: { cloudflare: { sent: number; costOre: number }; ses: { sent: number; costOre: number } };
};

export type Blocked = { email: string; reason: string; firstSeenAt: string; lastSeenAt: string; hits: number };

export type Inbound = {
  id: string;
  /** unsubscribe | reply | unknown */
  kind: string;
  /** forwarded | rejected | failed */
  outcome: string;
  handle: string | null;
  fromAddress: string;
  toLocalPart: string;
  errorName: string | null;
  createdAt: string;
};

export type Email = {
  at: string;
  windowHours: number;
  trend: number[] | null;
  /** Null: Skribb has no analytics token. */
  delivery: Area<Delivery> | null;
  suppressions: Area<{ recent: Blocked[]; total: number }>;
  inbound: Area<Inbound[]>;
  retentionMonths: number;
};

export type Sample = { id: string; label: string; lane: string; to: string; fixtures: { id: string; label: string }[] };
export type Samples = { at: string; mails: Sample[] };
export type SampleMail = {
  at: string;
  id: string;
  /** The example it's rendered from; "" for the sample's own facts. */
  eksempel: string;
  subject: string;
  /** Null for a mail sent as text only. */
  html: string | null;
  text: string;
};

export const EMAIL_WINDOWS = [
  { id: "hour", label: "1 hour", hours: 1 },
  { id: "day", label: "24 hours", hours: 24 },
  { id: "week", label: "7 days", hours: 168 },
  { id: "month", label: "30 days", hours: 720 },
] as const;
export type EmailWindow = (typeof EMAIL_WINDOWS)[number]["id"];

/** An answer with these keys in it, or why it is not one. */
export function answered(raw: unknown, ...has: string[]): Record<string, unknown> {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (r.ok === false) throw new Error(typeof r.error === "string" ? r.error : "Skribb rejected the request.");
  if (!has.every((key) => key in r)) throw new Error("Skribb answered with something else.");
  return r;
}

export const parseEmail = (raw: unknown): Email => answered(raw, "at", "windowHours", "delivery", "suppressions", "inbound") as unknown as Email;

export function parseSamples(raw: unknown): Samples {
  const r = answered(raw, "mails");
  if (!Array.isArray(r.mails)) throw new Error("Skribb answered with something else.");
  return r as unknown as Samples;
}

/** Skribb answers null for a mail it doesn't have. */
export function parseSample(raw: unknown): SampleMail {
  if (raw === null) throw new Error("Skribb has no such mail.");
  return answered(raw, "id", "subject", "text") as unknown as SampleMail;
}
