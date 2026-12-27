/** Domains: what needs someone, how the business goes, what's in trouble, what's coming, and every name. */
import type { Block, LeafBlock } from "../../blocks.ts";
import { ago, count, day, daysUntil, hours, kroner, plural, signedCount } from "../format.ts";
import { dataOf } from "../reports/area.ts";
import type { Domener, DomainDrift, DomainPortfolio, PlatformDomain, PortfolioDomain, TransferDrift, TransferRow } from "../reports/domener.ts";
import { accountCommand, area, type Cell, type Ctx, type Line, metrics, report, safely, section, table } from "./kit.ts";

const GONE: Record<string, string> = { expired: "Expired", quarantined: "Quarantined", transferred_out: "Moved out", deleted: "Deleted" };
const WAITING: Record<string, string> = {
  awaiting_token: "The customer is waiting for Norid's code",
  token_requested: "We're to ask Norid for the code",
  queued: "Runs on the next sweep",
  transferring: "Running now",
  transferred: "Moved in",
  cancelled: "Cancelled by the customer",
};
const named = (map: Record<string, string>, key: string) => (Object.hasOwn(map, key) ? map[key] : undefined);

const platformBad = (r: PlatformDomain) => !!r.renewalLastError || r.overdueForQueue || (r.daysLeft !== null && r.daysLeft < 0);

/** What needs a person, as Skribb's own morning report counts it. */
export function domainNeeds(p: Domener): string[] {
  const out: string[] = [];
  const say = (n: number, one: string, many: string) => n > 0 && out.push(`${count(n)} ${n === 1 ? one : many}`);
  const d = dataOf(p.drift);
  if (d) {
    const held = d.stuckOrders.filter((o) => o.status === "held").length;
    const spent = d.stuckRenewals.filter((r) => r.dueAt === null).length;
    const givenUp = d.paymentTrouble.filter((r) => r.state === "given_up").length;
    if (!d.registryConfigured && d.activeDomains > 0) out.push("Skribb has no connection to the registry");
    say(held, "order is paid but held, not registered", "orders are paid but held, not registered");
    say(d.ordersLate - held, "order is late in registering", "orders are late in registering");
    say(d.overdue.length, "domain is past its expiry and still active", "domains are past their expiry and still active");
    say(spent, "renewal is paid and out of attempts", "renewals are paid and out of attempts");
    say(d.stuckRenewals.length - spent, "renewal is retrying after an error", "renewals are retrying after an error");
    say(givenUp, "card was given up on by Stripe", "cards were given up on by Stripe");
    say(d.paymentTrouble.length - givenUp, "payment is being declined and retried", "payments are being declined and retried");
    say(d.dnssecTrouble.length, "domain can't complete DNSSEC", "domains can't complete DNSSEC");
    say(d.failed7d, "order failed this week", "orders failed this week");
    say(d.renewalsDue.filter((r) => !r.autoRenew).length, "domain expires soon and won't renew itself", "domains expire soon and won't renew themselves");
  }
  say((dataOf(p.platform) ?? []).filter(platformBad).length, "of Skribb's own domains needs a look", "of Skribb's own domains need a look");
  say((dataOf(p.transfers)?.waitingOnUs ?? []).filter((t) => t.idleHours >= p.staleOnUsHours).length, "transfer has stopped on our side", "transfers have stopped on our side");
  return out;
}

function numbers(p: Domener, now: number): Block {
  const d = dataOf(p.drift);
  const f = dataOf(p.portfolio);
  const net = (x: DomainPortfolio["pace"]) => x.registered + x.transferredIn - x.lost;
  const renewing = f?.domains.filter((x) => {
    const left = daysUntil(x.expiresAt, now);
    return x.status === "active" && !x.platform && x.autoRenew && left !== null && left >= 0 && left <= f.days;
  });
  const billed = renewing?.filter((x) => !x.included).length ?? 0;
  return metrics("Right now", [
    { label: "Active domains", value: d ? count(d.activeDomains) : "—", note: !d ? "Couldn't be read" : f ? `${signedCount(net(f.pace))} in ${f.days} days, ${signedCount(net(f.before))} the ${f.days} before` : `${count(d.registered7d)} registered this week` },
    f && { label: `New, ${f.days} days`, value: count(f.pace.registered + f.pace.transferredIn), note: `${count(f.pace.registered)} registered, ${count(f.pace.transferredIn)} moved in` },
    f && { label: `Lost, ${f.days} days`, value: count(f.pace.lost), note: `${count(f.before.lost)} the ${f.days} before` },
    d && { label: "Orders under way", value: count(d.ordersInFlight), ...(d.ordersLate > 0 ? { tone: "warn" as const, note: `${count(d.ordersLate)} late` } : {}) },
    f && renewing && { label: `Renewing, ${f.days} days`, value: count(renewing.length), note: `${kroner(billed * f.priceOre)} at list price` },
    d && { label: "Last word from the registry", value: ago(d.lastRegistryContactAt, now) },
  ]);
}

const ORDER: Record<string, Cell> = { paid: "Paid, waiting", registering: "Registering", held: { text: "Held", tone: "bad" } };
const orderState = (status: string): Cell => (Object.hasOwn(ORDER, status) ? ORDER[status]! : status);
const nextTry = (ts: string, now: number) => ((daysUntil(ts, now) ?? 0) <= 0 ? "Within a day" : day(ts, now));

function trouble(d: DomainDrift, now: number): Block[] {
  const lines: Line[] = [];
  const add = (name: string, what: string, state: Cell, detail: string) => lines.push({ id: `trouble-${lines.length}`, cells: [name, what, state, detail] });
  for (const r of d.overdue) add(r.displayDomain, "Past expiry", { text: day(r.expiresAt, now), tone: "bad" }, "Still marked active");
  for (const r of d.stuckRenewals) add(r.displayDomain, "Renewal", r.dueAt === null ? { text: "Out of attempts", tone: "bad" } : { text: `Tries again ${day(r.dueAt, now)}`, tone: "warn" }, `${plural(r.attempts, "try", "tries")}, expires ${day(r.expiresAt, now)}. ${r.lastError ?? ""}`);
  for (const r of d.paymentTrouble) add(r.displayDomain, "Payment", r.state === "given_up" ? { text: "Given up", tone: "bad" } : { text: "Declined, retrying", tone: "warn" }, `${r.since ? `Since ${day(r.since, now)}, ` : ""}expires ${day(r.expiresAt, now)}`);
  for (const r of d.dnssecTrouble) add(r.displayDomain, "DNSSEC", { text: "Failing", tone: "bad" }, r.lastError);
  for (const f of d.failures) add("Registry", f.kind, { text: f.code ? `Refused (${f.code})` : "Failed", tone: "warn" }, `${f.detail ?? "No text"}, ${ago(f.createdAt, now)}`);
  return [
    ...(d.stuckOrders.length > 0
      ? [table("Orders that haven't registered", ["Domain", "State", "Error", { label: "Tries", num: true }, "Next try", { label: "Ordered", minor: true }],
          d.stuckOrders.map((o) => ({ id: o.id, cells: [o.displayDomain, orderState(o.status), o.lastError ?? "—", count(o.attempts), o.nextAttemptAt ? nextTry(o.nextAttemptAt, now) : "Not planned", day(o.createdAt, now)] })))]
      : []),
    ...(lines.length > 0 ? [table("In trouble", ["Domain", "What", "State", "Detail"], lines)] : []),
  ];
}

function transfersBlocks(ctx: Ctx, t: TransferDrift, staleHours: number): Block[] {
  const phrase = (r: TransferRow) =>
    r.status === "awaiting_credential" ? (r.credentialAttempts > 0 ? `The code was refused ${plural(r.credentialAttempts, "time")}` : "No transfer code yet") : (named(WAITING, r.status) ?? r.lastError ?? r.status);
  const lines = (rows: TransferRow[], who: Cell, stale = false) => rows.map((r) => ({
    id: r.id,
    command: accountCommand(ctx, { email: r.writerEmail }),
    cells: [r.displayDomain, who, phrase(r), stale && r.idleHours >= staleHours ? { text: hours(r.idleHours), tone: "bad" as const } : hours(r.idleHours), r.writerEmail],
  }));
  return [table("Transfers", ["Domain", "Waiting on", "State", "Still for", { label: "Owner", minor: true }], [
    ...lines(t.failed, { text: "Failed", tone: "bad" }),
    ...lines(t.waitingOnUs, "Us", true),
    ...lines(t.waitingOnCustomer, "Customer"),
    ...lines(t.settled, "Done"),
  ], "No transfers under way.")];
}

function useOf(d: PortfolioDomain): string {
  if (d.platform) return "Skribb itself";
  if (d.use?.startsWith("sub:")) return `Shows ${d.use.slice(4)}`;
  if (d.use === "dns") return "Own DNS records";
  if (d.use === "none") return "Parked";
  if (d.use === "redirect") return d.redirectTo ? `Forwards to ${d.redirectTo}` : "Forwards";
  return "Not pointed anywhere yet";
}

function stateOf(d: PortfolioDomain): Cell {
  if (d.status !== "active") return named(GONE, d.status) ?? d.status;
  if (d.paymentState === "given_up") return { text: "Payment given up", tone: "bad" };
  if (d.renewalLastError) return { text: "Renewal failing", tone: "bad" };
  if (d.paymentState) return { text: "Payment failing", tone: "warn" };
  if (d.dnssec === "failing") return { text: "DNSSEC failing", tone: "bad" };
  return "Active";
}

function portfolioBlocks(ctx: Ctx, f: DomainPortfolio): Block[] {
  const { now } = ctx;
  const left = (d: PortfolioDomain) => daysUntil(d.expiresAt, now) ?? Number.POSITIVE_INFINITY;
  const byExpiry = [...f.domains].sort((a, b) => Number(a.status !== "active") - Number(b.status !== "active") || left(a) - left(b));
  const renews = (d: PortfolioDomain): Cell => (d.platform ? "By us" : d.autoRenew ? (d.included ? "Yes, in the plan" : "Yes") : { text: "No", tone: "warn" });
  const owner = (d: PortfolioDomain) => (d.platform ? "Skribb" : d.writerEmail);
  const link = (d: PortfolioDomain) => (d.platform ? undefined : accountCommand(ctx, { email: d.writerEmail }));
  const soon = byExpiry.filter((d) => d.status === "active" && left(d) >= 0 && left(d) <= 60);
  const all: LeafBlock = table(f.domains.length > 200 ? "Soonest to expire" : undefined, ["Domain", "Owner", "Used for", "State", "Expires", { label: "Registered", minor: true }],
    byExpiry.map((d) => ({ id: `all-${d.domain}`, command: link(d), cells: [d.displayDomain, owner(d), useOf(d), stateOf(d), day(d.expiresAt, now), day(d.registeredAt, now)] })), "No domains yet.");
  return [
    table("Expiring in the next 60 days", ["Domain", { label: "Days left", num: true }, "Renews itself", "Owner", { label: "Expires", minor: true }],
      soon.map((d) => ({ id: d.domain, command: link(d), cells: [d.displayDomain, count(left(d)), renews(d), owner(d), day(d.expiresAt, now)] })), "None."),
    section("Every domain", f.truncated ? "Skribb cut the list, so there are more than these." : undefined, [all]),
  ];
}

const platformTable = (rows: PlatformDomain[], now: number): Block =>
  table("Skribb's own domains", ["Domain", { label: "Days left", num: true }, "Renewal", { label: "Expires", minor: true }],
    [...rows].sort((a, b) => Number(platformBad(b)) - Number(platformBad(a)) || (a.daysLeft ?? 0) - (b.daysLeft ?? 0)).map((r) => ({
      id: r.domain,
      cells: [
        r.displayDomain,
        r.daysLeft === null ? "—" : count(r.daysLeft),
        r.renewalLastError ? { text: `Failed ${plural(r.renewalAttempts, "time")}: ${r.renewalLastError}`, tone: "bad" } : r.overdueForQueue ? { text: "Should have been queued by now", tone: "bad" } : r.renewalDueAt ? "Queued for the next run" : "Queued 30 days before expiry",
        day(r.expiresAt, now),
      ],
    })), "None.");

export function domainsBlocks(ctx: Ctx): Block[] {
  const { snap, now } = ctx;
  return report("domener", snap.reports.domener, (p) => [
    ...safely("Needs you", () => [table("Needs you", ["What"], domainNeeds(p).map((text, i) => ({ id: `need-${i}`, cells: [text] })), "Nothing needs you in what could be read.")]),
    ...safely("Right now", () => [numbers(p, now)]),
    ...area("Orders and trouble", p.drift, (d) => trouble(d, now)),
    ...area("Transfers", p.transfers, (t) => transfersBlocks(ctx, t, p.staleOnUsHours)),
    ...area("Every domain", p.portfolio, (f) => portfolioBlocks(ctx, f)),
    ...area("Skribb's own domains", p.platform, (rows) => [platformTable(rows, now)]),
  ]);
}
