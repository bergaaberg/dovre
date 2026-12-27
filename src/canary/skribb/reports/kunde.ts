/**
 * One customer, looked up by address, handle or publication (`Ops.kunde`), read when their page is
 * opened and kept nowhere. Skribb's answer as its `Ops` entrypoint sends it.
 */
import type { Area } from "./area.ts";
import type { Logged } from "./helse.ts";
import type { Writer } from "./skribenter.ts";

export type Reader = { id: string; email: string; name: string | null; deletedAt: string | null; purgeAfter: string | null; lastActiveAt: string | null; createdAt: string };

export type CustomerPublication = {
  id: string;
  subdomain: string;
  title: string;
  /** Where provisioning got to, and what it said if it stopped. */
  step: string | null;
  error: string | null;
  attempts: number;
  plan: string | null;
  /** When a running trial without a card ends. */
  trialEndsAt: string | null;
};

export type CustomerDomain = { domain: string; status: string; expiresAt: string; autoRenew: boolean; paymentState: string | null; renewalDueAt: string | null };
export type CustomerTransfer = { displayDomain: string; status: string; credentialAttempts: number; lastError: string | null; updatedAt: string };
export type CustomerSubscription = { tenantHandle: string; confirmedAt: string | null; unsubscribedAt: string | null; frequency: string; muted: boolean };
export type CustomerOrder = { id: string; subdomain: string | null; status: string; totalOre: number; createdAt: string };
export type CustomerMessage = { id: string; subject: string; toLocalPart: string; readAt: string | null; archivedAt: string | null; createdAt: string };
export type Suppression = { email: string; reason: string; firstSeenAt: string; lastSeenAt: string; hits: number };
/** A step since signup, from the database: nothing from before the account is here. */
export type JourneyStep = { at: string; kind: string; subdomain: string | null; detail: string };

export type Card = {
  /** What was asked, as Skribb normalised it. */
  query: string;
  email: string | null;
  empty: boolean;
  writer: Writer | null;
  /** Every package in force across the writer's publications. */
  plans: string[];
  reader: Reader | null;
  publications: CustomerPublication[];
  domains: CustomerDomain[];
  transfers: CustomerTransfer[];
  subscriptions: CustomerSubscription[];
  orders: CustomerOrder[];
  suppression: Suppression | null;
  messages: CustomerMessage[];
  /** What operators have done to this customer. */
  actions: Logged[];
  /** Oldest first. Left out by an older Skribb. */
  journey?: JourneyStep[];
};

export type Plan = { plan: string; label: string };
export type Kunde = { at: string; query: string; card: Area<Card> | null; plans: Plan[] };
/** A customer as read: the card, and the packages Skribb sells. */
export type Customer = { card: Card; plans: Plan[] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const LISTS = ["plans", "publications", "domains", "transfers", "subscriptions", "orders", "messages", "actions"] as const;

/** The customer in Skribb's answer, or an error saying why there isn't one. */
export function parseCustomer(raw: unknown): Customer {
  if (isObj(raw) && raw.ok === false) throw new Error(typeof raw.error === "string" ? raw.error : "Skribb rejected the lookup.");
  const card = isObj(raw) ? raw.card : undefined;
  if (isObj(card) && typeof card.error === "string") throw new Error(card.error);
  if (!isObj(raw) || !isObj(card) || !isObj(card.data) || typeof card.data.empty !== "boolean" || LISTS.some((k) => !Array.isArray((card.data as Record<string, unknown>)[k]))) {
    throw new Error("Skribb answered with something else.");
  }
  return { card: card.data as Card, plans: Array.isArray(raw.plans) ? (raw.plans as Plan[]) : [] };
}
