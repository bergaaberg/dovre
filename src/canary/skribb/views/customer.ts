/** One customer's full record, read when their page is opened: what they have, did and had done to them. */
import { type ActionDescriptor, BLOCK_LIMITS, type FieldValue, type LeafBlock } from "../../blocks.ts";
import { type Account, statusOf } from "../accounts.ts";
import { count, day, kroner, plural, since, timeOf, when } from "../format.ts";
import type { Card, Customer, CustomerDomain, Plan } from "../reports/kunde.ts";
import type { Publication } from "../reports/skribenter.ts";
import { SKRIBB_WRITE_KINDS, sanitizeOpsText } from "../types.ts";
import { type Cell, failed, metrics, recordCommand, safely, table } from "./kit.ts";

const JOURNEY: Record<string, string> = {
  signup: "Signed up", publication: "Made a publication", "welcome-done": "Finished the welcome steps", mail: "Got mail",
  "stripe-ready": "Stripe ready", published: "Went live", "first-visits": "First visitors", "hub-section": "First opened a hub section",
  "first-post": "First post", post: "Posted", "first-subscriber": "First subscriber", "for-sale": "First thing for sale",
  "domain-live": "Own domain live", domain: "Bought a domain", trial: "Started a trial", plan: "Package",
  offboarding: "Started leaving", deleted: "Deleted the account", "last-seen": "Last seen",
};
const say = (map: Record<string, string>, key: string) => (Object.hasOwn(map, key) ? map[key]! : key);
const planLabel = (plan: string, plans: readonly Plan[]) => plans.find((p) => p.plan === plan)?.label ?? plan;

export const field = (label: string, value: string, more: Partial<FieldValue> = {}): FieldValue => ({ label, value: sanitizeOpsText(value, 300), ...more });

/** The facts only the full record has: the package, and the reader account on the same address. */
export function recordFields({ card, plans }: Customer, now: number): FieldValue[] {
  const r = card.reader;
  return [
    ...(card.writer ? [field("Package", card.plans.map((p) => planLabel(p, plans)).join(", ") || "None")] : []),
    ...(r
      ? [r.deletedAt
          ? field("Reader account", `Deleted ${day(r.deletedAt, now)}${r.purgeAfter ? `, gone for good ${day(r.purgeAfter, now)}` : ""}`, { tone: "warn" })
          : field("Reader account", `Since ${day(r.createdAt, now)}${r.lastActiveAt ? `, last active ${when(r.lastActiveAt, now)}` : ""}`)]
      : []),
  ];
}

function renewal(d: CustomerDomain): Cell {
  if (d.paymentState) return { text: d.paymentState === "failing" ? "Card failing" : "Payment given up", tone: "bad" };
  if (d.renewalDueAt) return { text: "Not done yet", tone: "warn" };
  return d.autoRenew ? "Renews itself" : { text: "Doesn't renew", tone: "warn" };
}

/** Each part of the record on its own, so an odd one never hides the rest. Empty parts are left out. */
export function recordBlocks({ card, plans }: Customer, now: number, known: readonly Publication[] = []): LeafBlock[] {
  const part = (title: string, rows: readonly unknown[], build: () => LeafBlock) => (rows.length > 0 ? (safely(title, () => [build()]) as LeafBlock[]) : []);
  const signup = card.writer?.createdAt;
  const posts = new Map([...known, ...(card.writer?.publications ?? [])].map((p) => [p.id, p]));
  const blocked = card.suppression;
  const stopped = card.publications.filter((p) => p.error);
  return [
    metrics("In numbers", [
      { label: "Publications", value: count(card.publications.length) },
      { label: "Domains", value: count(card.domains.length) },
      { label: "Subscriptions", value: count(card.subscriptions.length) },
      { label: "Orders", value: count(card.orders.length) },
    ]),
    ...part("Blocked from email", blocked ? [blocked] : [], () => ({
      kind: "properties",
      title: "Blocked from email",
      fields: [
        field("Now", "Skribb skips sending to this address", { tone: "bad" }),
        field("Why", blocked!.reason),
        field("First blocked", when(blocked!.firstSeenAt, now)),
        field("Last blocked", `${when(blocked!.lastSeenAt, now)}, ${count(blocked!.hits)} in all`),
      ],
    })),
    ...part("Publications", card.publications, () => table("Publications", ["Publication", "Package", "Setup", { label: "Posts", num: true, minor: true }],
      card.publications.map((p) => ({
        id: p.id,
        cells: [
          `${p.title} (${p.subdomain})`, `${p.plan ? planLabel(p.plan, plans) : "Free"}${p.trialEndsAt ? `, trial to ${day(p.trialEndsAt, now)}` : ""}`,
          p.error ? { text: `Stopped at ${p.step ?? "start"}`, tone: "bad" as const } : p.step ?? "Not recorded",
          posts.get(p.id)?.posts === undefined ? "Unknown" : count(posts.get(p.id)!.posts!),
        ],
      })))),
    // In full, since a table would cut it short.
    ...part("Why setup stopped", stopped, () => ({
      kind: "properties",
      title: "Why setup stopped",
      fields: stopped.slice(0, BLOCK_LIMITS.maxProperties).map((p) => field(sanitizeOpsText(p.subdomain, 100), `${p.error} (${plural(p.attempts, "attempt")})`, { tone: "bad" })),
    })),
    ...part("Domains", card.domains, () => table("Domains", ["Domain", "Expires", "Renewal", { label: "Status", minor: true }],
      [...card.domains].sort((a, b) => (timeOf(a.expiresAt) ?? 0) - (timeOf(b.expiresAt) ?? 0)).map((d) => ({ id: d.domain, cells: [d.domain, day(d.expiresAt, now), renewal(d), d.status] })))),
    ...part("Domains moving in", card.transfers, () => table("Domains moving in", ["Domain", "Status", "Last error", { label: "Updated", minor: true }],
      card.transfers.map((t) => ({
        id: t.displayDomain,
        cells: [t.displayDomain, `${t.status}${t.credentialAttempts > 0 ? `, ${plural(t.credentialAttempts, "rejected code")}` : ""}`, t.lastError ?? "None", when(t.updatedAt, now)],
      })))),
    ...part("Since signup", card.journey ?? [], () => table("Since signup", ["Step", "When", "After signup", { label: "Where", minor: true }],
      [...card.journey!].sort((a, b) => (timeOf(a.at) ?? Infinity) - (timeOf(b.at) ?? Infinity) || 0).map((j, i) => ({
        id: `step-${i}`,
        cells: [[say(JOURNEY, j.kind), j.detail].filter(Boolean).join(": "), when(j.at, now), j.kind === "signup" ? "" : since(signup, j.at), j.subdomain ?? ""],
      })))),
    ...part("Subscribes to", card.subscriptions, () => table("Subscribes to", ["Publication", "Standing", "How often"],
      card.subscriptions.map((s) => ({
        id: s.tenantHandle,
        cells: [s.tenantHandle, s.unsubscribedAt ? `Unsubscribed ${day(s.unsubscribedAt, now)}` : s.confirmedAt ? `Confirmed ${day(s.confirmedAt, now)}` : "Not confirmed", `${s.frequency}${s.muted ? ", muted" : ""}`],
      })))),
    ...part("Orders", card.orders, () => table("Orders", ["From", { label: "Total", num: true }, "Status", { label: "When", minor: true }, { label: "Order", minor: true }],
      card.orders.map((o) => ({ id: o.id, cells: [o.subdomain ?? "Unknown publication", kroner(o.totalOre), o.status, when(o.createdAt, now), o.id.slice(0, 8)] })))),
    ...part("Wrote to Skribb", card.messages, () => table("Wrote to Skribb", ["Subject", "When", "Standing", { label: "To", minor: true }],
      card.messages.map((m) => ({ id: m.id, command: recordCommand("message", m.id), cells: [m.subject, when(m.createdAt, now), m.archivedAt ? "Archived" : m.readAt ? "Read" : "Unread", `${m.toLocalPart}@skribb.no`] })))),
    ...(safely("Done by operators", () => [table("Done by operators", ["What", "When", "Outcome", { label: "By", minor: true }],
      card.actions.map((l, i) => ({
        id: `log-${i}`,
        cells: [
          `${[l.phrase || l.action, l.targetLabel ?? l.target].filter(Boolean).join(" ")}${l.detail ? ` (${l.detail})` : ""}`, when(l.createdAt, now),
          l.outcome === "ok" ? "Done" : l.outcome === "refused" ? "No change" : { text: "Failed", tone: "bad" as const }, l.actorEmail ?? l.actorId,
        ],
      })), "Nothing yet.")]) as LeafBlock[]),
  ];
}

/** Pause or Resume, whichever changes something. An account under deletion has neither. */
export function toggle(a: Pick<Account, "id" | "name" | "status">): ActionDescriptor[] {
  if (a.status === "deleted") return [];
  const pausing = a.status === "active";
  const verb = pausing ? "Pause" : "Resume";
  const name = sanitizeOpsText(a.name, 80);
  return [{
    id: `${pausing ? "pause" : "resume"}-${a.id}`,
    op: SKRIBB_WRITE_KINDS.toggleAccount,
    label: `${verb} account`,
    question: pausing ? `Pause ${name}? They lose access to Skribb at once and can't sign in until it's resumed.` : `Resume ${name}? They can sign in again.`,
    writeKind: SKRIBB_WRITE_KINDS.toggleAccount,
    version: a.status,
    tone: pausing ? "bad" : "ok",
    target: { id: a.id, status: pausing ? "paused" : "active" },
  }];
}

const restore = (type: "writer" | "reader", id: string, deletedAt: string, question: string): ActionDescriptor => ({
  id: `restore-${type}`,
  op: SKRIBB_WRITE_KINDS.restoreAccount,
  label: type === "writer" ? "Restore account" : "Restore reader account",
  question,
  writeKind: SKRIBB_WRITE_KINDS.restoreAccount,
  version: sanitizeOpsText(`${id} ${deletedAt}`),
  target: { id, type },
});

/** One button per package the writer isn't already on alone, each naming what it does: this is money. */
function packages({ card, plans }: Customer, name: string): ActionDescriptor[] {
  const w = card.writer;
  // Skribb has nowhere to put a package without a publication.
  if (!w || w.deletedAt || card.publications.length === 0) return [];
  const version = sanitizeOpsText(`${w.id} ${[...card.plans].sort().join(" ") || "none"}`);
  const action = (plan: string, label: string, question: string): ActionDescriptor => ({
    id: `plan-${plan || "none"}`, op: SKRIBB_WRITE_KINDS.setPlan, label, question, writeKind: SKRIBB_WRITE_KINDS.setPlan, version, target: { id: w.id, plan },
  });
  const offered = plans
    // The rest of a page's eight actions are the account, its reader account, the email block and removing a package.
    .filter((p) => /^[a-z0-9_-]{1,16}$/.test(p.plan) && !(card.plans.length === 1 && card.plans[0] === p.plan)).slice(0, 4)
    .map((p) => {
      const label = sanitizeOpsText(p.label, 40);
      return { ...action(p.plan, `Put on ${label}`, `Put ${name} on ${label}? It applies at once to all their publications. Skribb refuses if Stripe manages their subscription.`), id: `plan-${p.plan.replaceAll("_", "-")}` };
    });
  return card.plans.length > 0
    ? [...offered, { ...action("", "Remove package", `Remove ${name}'s package? They lose what it unlocks at once. Skribb refuses if Stripe manages their subscription.`), tone: "bad" }]
    : offered;
}

/** An address a write can carry as it is. An odder one is shown, but not acted on. */
const ADDRESS = /^[^\s<>"\x00-\x1f]{1,64}@[^\s<>"\x00-\x1f]{1,255}$/;

export function recordActions(customer: Customer): ActionDescriptor[] {
  const { writer: w, reader: r, suppression: s } = customer.card;
  const name = sanitizeOpsText(w?.displayName || w?.handle || undefined, 80, "this account");
  return [
    ...(w?.deletedAt
      ? [restore("writer", w.id, w.deletedAt, `Restore ${name}? The account leaves deletion and gets access again. Its prices and visibility have to be set up again.`)]
      : w ? toggle({ id: w.id, name, status: statusOf(w) }) : []),
    ...packages(customer, name),
    ...(r?.deletedAt ? [restore("reader", r.id, r.deletedAt, `Restore the reader account for ${sanitizeOpsText(r.email, 120)}?`)] : []),
    ...(s && ADDRESS.test(s.email)
      ? [{
          id: "unblock-email", op: SKRIBB_WRITE_KINDS.unblockEmail, label: "Unblock email", writeKind: SKRIBB_WRITE_KINDS.unblockEmail,
          question: `Take ${sanitizeOpsText(s.email, 120)} off Skribb's blocked list? Cloudflare may keep its own.`,
          version: sanitizeOpsText(`blocked ${s.firstSeenAt}`), target: { address: s.email },
        }]
      : []),
  ];
}

/** Where the customer stands, for somebody without an account page of their own. */
export function standing(card: Card): FieldValue {
  const w = card.writer;
  if (w) return { deleted: field("Status", "Deleted", { tone: "bad" }), paused: field("Status", "Paused", { tone: "warn" }), active: field("Status", "Active") }[statusOf(w)];
  return field("Status", card.reader ? (card.reader.deletedAt ? "Reader account deleted" : "Reader") : "No account");
}

export const unread = (why: string): LeafBlock => failed("Full record", why);
