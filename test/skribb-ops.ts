/** A made-up Skribb `Ops` entrypoint with something in every report, for the canary pack's tests. */
import type { SkribbReports } from "../src/canary/skribb.ts";
import type { MovementTotals } from "../src/canary/skribb/reports/inntekt.ts";
import type { Card, Kunde } from "../src/canary/skribb/reports/kunde.ts";
import type { Application, Mailbox, Message } from "../src/canary/skribb/reports/postboks.ts";
import type { DeliveryGroup, Email, SampleMail, Samples } from "../src/canary/skribb/reports/epost.ts";
import type { StatusPage } from "../src/canary/skribb/reports/status.ts";
import type { Writer } from "../src/canary/skribb/reports/skribenter.ts";
import type { FirstAudienceCount, FirstWeekCount, FunnelCounts, SignupGroup } from "../src/canary/skribb/reports/vekst.ts";

export const NOW = Date.UTC(2026, 11, 27, 10, 5);
const DAY = 86_400_000;
export const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();
/** D1's own way of writing a time, which some of Skribb's columns use. */
export const sql = (daysAgo: number) => at(daysAgo).slice(0, 19).replace("T", " ");

const writer = (id: string, displayName: string, created: number, seen: number | null, more: Partial<Writer> = {}): Writer => ({
  id, handle: id, displayName, email: `${id}@example.com`, status: "active", deletedAt: null, purgeAfter: null,
  createdAt: sql(created), lastActiveAt: seen === null ? null : at(seen), publications: [], ...more,
});
const pub = (subdomain: string, title: string, posts: number, last: number | null) => ({
  id: `pub-${subdomain}`, subdomain, title, signupSource: null, posts, lastPostAt: last === null ? null : at(last),
});

function skribenter(): SkribbReports["skribenter"] {
  return {
    at: at(0),
    roster: { data: [
      writer("ola", "Ola Nordmann", 210, 0.1, { publications: [pub("ola", "Olas notater", 24, 2)] }),
      writer("kari", "Kari Hansen", 95, 3, {}),
      writer("fjord", "Fjord Kaffe", 40, 1, { publications: [pub("fjord", "Fjord Kaffe", 6, 9)] }),
      writer("ny", "Nina Ny", 2, 0.5, { publications: [pub("ny", "Ninas side", 0, null)] }),
      writer("tom", "Tom Strand", 12, 11),
      writer("per", "Per Hagen", 320, 75, { status: "suspended", publications: [pub("per", "Per skriver", 1, 300)] }),
      writer("liv", "Liv Berg", 410, 60, { publications: [pub("liv", "Livs hage", 38, 88)] }),
      writer("borte", "Bo Borte", 150, 20, { deletedAt: at(6), purgeAfter: at(-24) }),
    ] },
    runway: { data: [{ type: "skaper", email: "liv@example.com", startedAt: at(24), daysLeft: 6 }] },
    spotlight: { data: { pinned: null, showing: { subdomain: "ola", title: "Olas notater" }, candidates: [{ subdomain: "ola", title: "Olas notater", writerName: "Ola Nordmann", isPinned: false }] } },
  };
}

function helse(): SkribbReports["helse"] {
  const job = (name: string, state: "feiler" | "aldri" | "sen" | "ukjent" | "ok", okCount: number, errorCount = 0, last: number | null = 0.1) => ({
    job: name, okCount, errorCount, lastOkAt: last === null ? null : at(last), lastErrorAt: errorCount ? at(0.2) : null, avgOkMs: 1840, expected: { job: name, maxAgeMin: 1560, errorAlertAt: 3 }, state,
  });
  const script = (name: string, scope: string, requests: number, errors: number, flagged = false) => ({
    script: name, scope, requests, errors, errorRate: errors / requests, avgCpuMs: 6, maxCpuMs: 180, p50WallMs: 38, p95WallMs: 210, p99WallMs: 940, flagged,
  });
  return {
    at: at(0), windowHours: 24, cronHours: 48, configured: true, standing: 2, jobsNeeding: 2,
    feed: { data: {
      webhookFailures: [{ event: "post.published", url: "https://hooks.example.com/in", title: "Fjord Kaffe", subdomain: "fjord", attempts: 8, lastStatusCode: 410, lastError: "Gone", createdAt: at(1) }],
      transferFailures: [], stripeApplyFailures: [], paymentReconcile: [], payoutReconcile: [],
      provisioningFailures: [{ handle: "ny", hostname: "ny.skribb.no", step: "ready", error: "HTTP 500: SEED_ERROR", attempts: 3, updatedAt: at(0.4) }],
    } },
    backlogs: { data: {
      webhookDueBacklog: 4, webhookFailed7d: 1, disabledEndpoints: [], failingEndpoints: [],
      quotaPressure: [{ title: "Livs hage", subdomain: "liv", used: 940, allowance: 1000, hardCeiling: 1200, blocked: false }],
      apiStuckCount: 0, apiStuckKeys: [],
      standingJobs: [{ job: "image-backfill", value: 312, detail: null, since: at(3), label: "Image sizes", means: "Images still without sizes", standingHours: 70 }],
    } },
    jobs: { data: [job("reconcile-stripe", "ok", 2, 0, 0.6), job("reader-digest-weekly", "sen", 1, 0, 9), job("account-hard-delete", "feiler", 1, 4, 1.4), job("domain-renewals", "ok", 48), job("search-index", "ukjent", 0, 0, null)] },
    trend: [2100, 1800, 1500, 1200, 900, 700, 640, 700, 980, 1900, 3200, 4100, 4600, 4800, 5100, 4900, 5300, 5600, 5200, 4700, 4300, 3900, 3300, 2600],
    fleet: { data: {
      scripts: [script("skribb-web", "platform", 41200, 61), script("skribb-tenant", "tenant", 38900, 40), script("skribb-media", "platform", 3100, 96, true)],
      errors: [{ script: "skribb-media", error: "TypeError: Cannot read properties of null", count: 82 }], totals: { requests: 83200, errors: 197, errorRate: 197 / 83200 },
    } },
    auth: { data: {
      funnels: [{ method: "otp", requested: 120, verified: 98, failed: 9 }, { method: "passkey", requested: 0, verified: 41, failed: 2 }],
      reasons: [{ method: "otp", reason: "expired", count: 7 }], totals: { verified: 139, failed: 11, successRate: 139 / 150 },
      signup: { requested: 14, resent: 3, verified: 11, failed: [{ reason: "wrong_code", count: 2 }] },
    } },
    provisioning: { data: { summary: { buckets: [{ outcome: "succeeded", count: 9, houseCount: 1 }, { outcome: "failed", count: 1, houseCount: 0 }], total: 10, successRate: 0.9, successAvgAgeMs: 21_000, successMaxAgeMs: 64_000 }, failures: [{ step: "ready", error: "SEED_ERROR", count: 1 }] } },
    browser: { data: { total: 12, routes: 2, top: [{ route: "/priser", name: "TypeError", message: "x is undefined", kind: "error", count: 9, lastAt: at(0.1) }] } },
    hubRoutes: { data: { calls: 5200, turnedBack: 88, failed: 3, top: [{ route: "/api/posts/:id", calls: 610, turnedBack: 52, failed: 1, share: 53 / 610, statuses: [{ status: "409", count: 52 }, { status: "500", count: 1 }] }] } },
    integrity: [
      { id: "domains", title: "Domains and routes", compares: "domains and routes", detailHref: null, result: { ok: false, checked: 63, failed: 2, detail: "2 domains have no route", ranAt: at(0.3) } },
      { id: "plans", title: "Plans and Stripe", compares: "plans and Stripe", detailHref: null, result: { ok: true, checked: 41, failed: 0, detail: "41 agree", ranAt: at(0.3) } },
      { id: "media", title: "Media and storage", compares: "media rows and R2", detailHref: null, result: null },
    ],
    operatorLog: [{ action: "suspend", actorId: "op", actorEmail: "operator@example.com", targetLabel: "per", outcome: "ok", detail: null, createdAt: at(30), phrase: "suspended", target: null }],
    replica: null,
  };
}

const moved = (started: number, stopped: number, upgraded = 0): MovementTotals => ({
  kinds: { new: { count: started, ore: started * 14_900 }, reactivation: { count: 0, ore: 0 }, expansion: { count: upgraded, ore: upgraded * 15_000 }, contraction: { count: 0, ore: 0 }, churn: { count: stopped, ore: stopped * -14_900 } },
  netOre: (started - stopped) * 14_900 + upgraded * 15_000,
});

function inntekt(): SkribbReports["inntekt"] {
  const ends = [0, 0, 104_300, 149_000, 178_800, 223_500, 268_200, 298_000, 342_700, 402_300, 447_000, 506_600];
  const months = ends.map((endOre, i) => ({ month: new Date(Date.UTC(2026, i, 1)).toISOString().slice(0, 7), totals: moved(i % 4 + 1, i % 3 === 0 ? 1 : 0, i % 2), endOre }));
  return {
    at: at(0), windowHours: 720, configured: true, trend: null,
    mrr: { data: {
      plans: [
        { plan: "litt", name: "Litt", monthlyCount: 14, yearlyCount: 6, mrrOre: 198_000, trialCount: 3, grantCount: 1 },
        { plan: "mer", name: "Mer", monthlyCount: 7, yearlyCount: 2, mrrOre: 268_200, trialCount: 1, grantCount: 0 },
      ],
      domains: { payingCount: 21, includedCount: 9, mrrOre: 30_500 }, totalMrrOre: 506_600, addonCount: 2, addonMrrOre: 9_900, grantCount: 1, grantedAccountCount: 1, deletedWriterCount: 1, subscriberCount: 29, trialCount: 4,
      accountPackages: { count: 1, extraPublications: 2, mrrOre: 29_900 },
    } },
    ledger: { data: {
      startedAt: at(120), backfilledFromStripe: true, historyFrom: "2026-03-01", lastRunAt: at(0.3), window: moved(4, 1, 1), before: moved(3, 1), months,
      recent: [
        { writerId: "fjord", at: at(3), kind: "expansion", fromOre: 14_900, toOre: 29_900, name: "Fjord Kaffe", handle: "fjord" },
        { writerId: "ola", at: at(16), kind: "new", fromOre: 0, toOre: 14_900, name: "Ola Nordmann", handle: "ola" },
        { writerId: "gone", at: at(20), kind: "churn", fromOre: 14_900, toOre: 0, name: null, handle: null },
      ],
    } },
    accounts: { data: [
      { writerId: "fjord", name: "Fjord Kaffe", handle: "fjord", email: "fjord@example.com", mrrOre: 31_200, parts: [{ label: "Mer", mrrOre: 29_900 }, { label: "Domain", mrrOre: 1_300 }], since: at(38) },
      { writerId: "ola", name: "Ola Nordmann", handle: "ola", email: "ola@example.com", mrrOre: 14_900, parts: [{ label: "Litt", mrrOre: 14_900 }], since: at(16) },
      { writerId: "kari", name: "Kari Hansen", handle: "kari", email: "kari@example.com", mrrOre: 1_300, parts: [{ label: "Domain", mrrOre: 1_300 }], since: at(95) },
    ] },
    trials: { data: {
      cohorts: [{ month: "2026-11", started: 8, converted: 3, onTrial: 0, lapsed: 5 }, { month: "2026-12", started: 5, converted: 1, onTrial: 4, lapsed: 0 }],
      ending: [{ writerId: "ny", name: "Nina Ny", handle: "ny", plan: "Mer", endsAt: at(-5) }], endingDays: 7,
    } },
    billing: { data: { revenueOre: 512_300, health: { applied: 88, replay: 3, deferred: 0, error: 1 }, totalEvents: 92, kinds: [
      { kind: "invoice.paid", scope: "platform", count: 31, revenueOre: 482_100 }, { kind: "charge.succeeded", scope: "connect", count: 12, revenueOre: 30_200 }, { kind: "pakke.checkout.opened", scope: "platform", count: 6, revenueOre: 0 }, { kind: "pakke.checkout.expired", scope: "platform", count: 2, revenueOre: 0 },
    ] } },
  };
}

function vekst(): SkribbReports["vekst"] {
  const f = (signups: number): FunnelCounts => ({ signups, withPublication: Math.round(signups * 0.7), domainOnly: Math.round(signups * 0.2), live: Math.round(signups * 0.45), reached: Math.round(signups * 0.3), trial: Math.round(signups * 0.2), paying: Math.round(signups * 0.12), activeNow: Math.round(signups * 0.4), medianDaysToFirstPost: 1.4 });
  const week = (accounts: number, unknown = 0): FirstWeekCount => ({ accounts, firstUse: Math.round(accounts * 0.5), firstUseUnknown: unknown, returned: Math.round(accounts * 0.4), returnUnknown: unknown, published: Math.round(accounts * 0.4) });
  const aud = (accounts: number): FirstAudienceCount => ({ accounts, withPublication: accounts, published: Math.round(accounts * 0.4), secondPost: Math.round(accounts * 0.25), confirmed: Math.round(accounts * 0.2), publishedAndConfirmed: Math.round(accounts * 0.15), stillActive: Math.round(accounts * 0.3), unsubscribed: 0, imported: 1 });
  const g = (key: string, created: number): SignupGroup => ({ key, created, finished: Math.round(created * 0.7), agreement: Math.round(created * 0.6), passkey: Math.round(created * 0.2), published: Math.round(created * 0.4), paying: Math.round(created * 0.1) });
  const ev = (method: string, step: string, entry: string, product: string, intent: string, events: number) => ({ method, step, reason: "", lookup: "", intent, entry, product, account: "", events });
  return {
    at: at(0), configured: true,
    funnel: { data: {
      headline: { newThisWeek: 9, newWeekBefore: 12, recentSignups: 44, recentLive: 20, activeCreators: 63, trials: 4, trialsPaying: 1 },
      recent: f(44), cohorts: [52, 51, 50, 49].map((w, i) => ({ ...f(12 - i), week: w, weekStart: NOW - i * 7 * DAY })), excluded: { house: 3, granted: 1 },
      firstWeek: { from: NOW - 35 * DAY, until: NOW - 7 * DAY, total: week(35, 4), products: { nettsted: week(16), nettbutikk: week(5), publikasjon: week(9), unknown: week(0) }, preStripe: { viewed: 3, unknown: 0 } },
      firstAudience: { from: NOW - 35 * DAY, until: NOW - 7 * DAY, history: "", total: aud(35), products: { publikasjon: aud(9), nyhetsbrev: aud(5), nettsted: aud(16) } },
    } },
    activity: Array.from({ length: 28 }, (_, i) => ({ day: at(27 - i).slice(0, 10), active1d: 20, active7d: 48 + Math.round(i * 0.55 + (i % 5)), active28d: 120 })),
    wizard: { data: [{ door: "nettsted", opened: 80, resumed: 4, firm: 51, done: 30, kept: 12, dropped: 3, models: [], places: [{ place: "forside", count: 60 }, { place: "guide", count: 20 }], about: [], questions: [{ question: "firm", count: 74 }, { question: "offerings", count: 44 }, { question: "look", count: 6 }, { question: "address", count: 30 }], refused: [{ error: "taken", count: 2 }] }] },
    start: { data: { opened: 140, back: 6, picked: { nettsted: 70, publikasjon: 18 }, left: { "": 30, nettbutikk: 8 }, also: { videre: { nyhetsbrev: 9 }, lukket: {} } } },
    sources: { data: { total: 38, kinds: [{ kind: "direkte", label: "Direct or unmarked", count: 24 }, { kind: "guide", label: "Guide", count: 14 }], pages: [{ source: "guide-x", kindLabel: "Guide", label: "Start a newsletter", count: 9 }] } },
    signups: { data: { since: at(28), total: { created: 44, finished: 30, agreement: 26, passkey: 8, published: 20, paying: 5 }, product: [g("nettsted", 21), g("publikasjon", 14), g("", 9)], source: [g("direkte", 30), g("guide", 14)], planWish: [g("litt", 9), g("", 35)], ticks: [g("nyhetsbrev", 6)], domainWish: [g("ja", 17), g("nei", 27)] } },
    journey: { data: [{ from: at(13), until: at(6), counts: [ev("setup", "created", "wizard", "nettsted", "", 8), ev("setup", "created", "direct", "publikasjon", "", 3), ev("setup", "refused", "wizard", "nettsted", "", 2), ev("otp", "verified", "", "", "creator", 30), ev("otp", "verified", "", "", "reader", 55)] }] },
  };
}

function domener(): SkribbReports["domener"] {
  const name = (domain: string, owner: string, expires: number, more = {}) => ({
    domain, displayDomain: domain, status: "active", registeredAt: at(200), expiresAt: at(-expires), autoRenew: true, platform: false, included: false, writerEmail: `${owner}@example.com`, use: "none", redirectTo: null, dnssec: "signed" as const, paymentState: null, renewalLastError: null, ...more,
  });
  const transfer = (id: string, status: string, owner: string, idleHours: number, more = {}) => ({ id, displayDomain: `${id}.no`, status, credentialKind: null, credentialAttempts: 0, attempts: 0, lastError: null, tokenRequestedAt: null, writerEmail: `${owner}@example.com`, updatedAt: at(1), createdAt: at(3), idleHours, ...more });
  return {
    at: at(0), staleOnUsHours: 6,
    drift: { data: {
      activeDomains: 63, ordersInFlight: 2, ordersLate: 1, registered7d: 3, failed7d: 0, refunded7d: 0,
      stuckOrders: [{ id: "order-1", displayDomain: "fjordkaffe.no", status: "held", attempts: 4, lastError: "Norid: 2201 Authorization error", nextAttemptAt: null, createdAt: at(2) }],
      renewalsDue: [{ domain: "karihansen.no", displayDomain: "karihansen.no", expiresAt: at(-19), autoRenew: false }], overdue: [], stuckRenewals: [],
      paymentTrouble: [{ domain: "livshage.no", displayDomain: "livshage.no", expiresAt: at(-33), state: "failing", since: at(4) }],
      dnssecUnsigned: 1, dnssecTrouble: [], failures: [], lastRegistryContactAt: at(0.02), registryConfigured: true,
    } },
    platform: { data: [{ domain: "skribb.no", displayDomain: "skribb.no", expiresAt: at(-210), daysLeft: 210, renewalDueAt: null, renewalAttempts: 0, renewalLastError: null, overdueForQueue: false }] },
    transfers: { data: { waitingOnCustomer: [transfer("tomstrand", "awaiting_token", "tom", 20)], waitingOnUs: [transfer("kaffebonner", "queued", "fjord", 9)], failed: [], settled: [] } },
    portfolio: { data: {
      days: 30, pace: { registered: 6, transferredIn: 2, lost: 1 }, before: { registered: 4, transferredIn: 1, lost: 2 }, priceOre: 15_900, truncated: false,
      domains: [name("karihansen.no", "kari", 19, { autoRenew: false }), name("ola.no", "ola", 140, { use: "sub:ola", included: true }), name("livshage.no", "liv", 33, { use: "sub:liv", paymentState: "failing" }), name("skribb.no", "drift", 210, { platform: true }), name("gammel.no", "kari", -10, { status: "expired" })],
    } },
  };
}

function oversikt(): SkribbReports["oversikt"] {
  return {
    at: at(0),
    attention: { data: [
      { kind: "failing-job", job: "account-hard-delete", errorCount: 4, href: "/drift/helse" },
      { kind: "unhandled-errors", count: 2, href: "/drift/helse" },
      { kind: "domain", line: "1 order is paid but held: fjordkaffe.no", href: "/drift/domener" },
      { kind: "unread-inbox", count: 3, href: "/drift/postboks" },
    ] },
    growth: { data: { newThisWeek: 9, newWeekBefore: 12, recentSignups: 44, recentLive: 20, activeCreators: 63 } },
    mrrOre: { data: 506_600 },
  };
}

export const reports = (): SkribbReports => ({ oversikt: oversikt(), helse: helse(), skribenter: skribenter(), inntekt: inntekt(), vekst: vekst(), domener: domener() });

/** `Ops.kunde`: Fjord with something in every part, Bo under deletion, a reader, and otherwise nobody. */
export function kunde(q: string): Kunde {
  const none = (query: string): Card => ({
    query, email: null, empty: true, writer: null, plans: [], reader: null, publications: [], domains: [], transfers: [],
    subscriptions: [], orders: [], suppression: null, messages: [], actions: [], journey: [],
  });
  const reader = (id: string, name: string, deleted: number | null): NonNullable<Card["reader"]> => ({
    id, email: `${id}@example.com`, name, deletedAt: deleted === null ? null : at(deleted), purgeAfter: deleted === null ? null : at(deleted - 30), lastActiveAt: at(3), createdAt: sql(60),
  });
  const roster = skribenter().roster;
  const w = "data" in roster ? roster.data.find((x) => [x.email, x.handle].includes(q)) : undefined;
  let card = none(q);
  if (w) {
    card = {
      ...card, empty: false, email: w.email, writer: w,
      publications: w.publications.map((p) => ({ id: p.id, subdomain: p.subdomain, title: p.title, step: "ready", error: null, attempts: 1, plan: null, trialEndsAt: null })),
      journey: [{ at: w.createdAt, kind: "signup", subdomain: null, detail: "" }],
    };
  }
  if (w?.id === "fjord") {
    const publication = card.publications[0]!;
    card = {
      ...card, plans: ["mer"], reader: reader("fjord", "Fjord Kaffe", null),
      publications: [
        { ...publication, plan: "mer", trialEndsAt: at(-9) },
        { id: "pub-fjordrist", subdomain: "fjordrist", title: "Fjordristeriet", step: "seed", error: "HTTP 500: SEED_ERROR", attempts: 3, plan: null, trialEndsAt: null },
      ],
      domains: [
        { domain: "fjordkaffe.no", status: "active", expiresAt: at(-12), autoRenew: true, paymentState: "failing", renewalDueAt: at(1) },
        { domain: "fjordrist.no", status: "active", expiresAt: at(-200), autoRenew: false, paymentState: null, renewalDueAt: null },
      ],
      transfers: [{ displayDomain: "kaffefjord.no", status: "awaiting_code", credentialAttempts: 2, lastError: "invalid_auth_code", updatedAt: at(2) }],
      subscriptions: [{ tenantHandle: "ola", confirmedAt: at(30), unsubscribedAt: null, frequency: "weekly", muted: false }],
      orders: [{ id: "ord-91f2c0aa", subdomain: "ola", status: "paid", totalOre: 24_900, createdAt: at(18) }],
      suppression: { email: "fjord@example.com", reason: "hard_bounce", firstSeenAt: at(11), lastSeenAt: at(1), hits: 4 },
      messages: [{ id: "m1", subject: "Kan ikke koble til domenet", toLocalPart: "hei", readAt: at(5), archivedAt: null, createdAt: at(6) }],
      actions: [{ action: "resend", actorId: "op", actorEmail: "operator@example.com", targetLabel: "fjord", outcome: "ok", detail: "By hand", createdAt: at(4), phrase: "retried the startup of", target: null }],
      journey: [
        ...card.journey!,
        { at: at(39.9), kind: "publication", subdomain: "fjord", detail: "" },
        { at: at(39), kind: "published", subdomain: "fjord", detail: "" },
        { at: at(31), kind: "first-post", subdomain: "fjord", detail: "Vi brenner på nytt" },
        { at: at(12), kind: "something-new", subdomain: null, detail: "" },
        // Skribb sends it last, whatever came after it.
        { at: at(20), kind: "last-seen", subdomain: null, detail: "" },
      ],
    };
  }
  if (q === "leser@example.com") card = { ...card, empty: false, email: q, reader: reader("leser", "Lise Leser", 4) };
  return { at: at(0), query: q, card: { data: card }, plans: [{ plan: "litt", label: "Skribb Litt" }, { plan: "mer", label: "Skribb Mer" }] };
}

/** `Ops.postboks`: something in every box, and only the box asked for. */
export function postboks(vis: string): Mailbox {
  const message = (id: string, from: string, subject: string, body: string, days: number, more: Partial<Message> = {}): Message => ({
    id, toLocalPart: "studio", fromAddress: from, subject, body, forwardOutcome: "sent", readAt: at(days - 0.1), archivedAt: null, createdAt: sql(days), machineSender: false, hub: null, replies: [], ...more,
  });
  const application = (id: string, handle: string, more: Partial<Application> = {}): Application => ({
    id, handle, writerId: "ola", reason: "Jeg driver en butikk med samme navn, og kundene leter etter den.", status: "pending", feeOre: 49_900, paidAt: null, decidedAt: null, decidedBy: null,
    decisionNote: null, claimExpiresAt: null, createdAt: at(2), writerEmail: "ola@example.com", writerName: "Ola Nordmann", publicationTitle: "Olas notater", publicationSubdomain: "ola", lapsed: false, ...more,
  });
  return {
    at: at(0), vis, counts: { data: { unread: 2, openReports: 1, pendingHandles: 1 } },
    mail: vis === "innboks"
      ? { data: [
          message("m1", "fjord@example.com", "Hjelp med domenet", "Hei,\r\n\r\nDomenet mitt virker ikke etter flyttingen.\n\nHilsen Fjord", 0.2, {
            toLocalPart: "post", readAt: null, forwardOutcome: "hub",
            hub: { writerId: "fjord", publicationId: "pub-fjord", subdomain: "fjord", fromPath: "/oversikt/domene", plans: "mer", paying: true },
          }),
          message("m2", "leser@example.com", "Finner ikke igjen nyhetsbrevet", "Hvor blir det av?", 1, { readAt: null, forwardOutcome: "failed" }),
          message("m3", "kari@example.com", "Takk", "Det virket.", 3, { replies: [{ id: "r1", body: "Så bra!", fromLocalPart: "studio", createdAt: at(2.5) }] }),
          message("m4", "mailer-daemon@example.net", "Undeliverable", "", 4, { toLocalPart: "norid", machineSender: true }),
        ] }
      : vis === "arkiv" ? { data: [message("old_1", "tom@example.com", "Spørsmål om pris", "Hva koster det?", 40, { archivedAt: at(39) })] } : null,
    reports: vis === "rapporter"
      ? { data: {
          open: [{ id: "rep1", url: "https://liv.skribb.no/innlegg", category: "spam", note: "Ligner svindel", reporterEmail: "leser@example.com", status: "new", createdAt: at(1) }],
          closed: [{ id: "rep2", url: "https://per.skribb.no/", category: "annet", note: null, reporterEmail: null, status: "dismissed", createdAt: at(9) }],
        } }
      : null,
    handles: vis === "adresser"
      ? { data: { pending: [application("q1", "butikk")], decided: [application("q2", "nyheter", { status: "declined", decidedAt: at(5), decidedBy: "operator@example.com", decisionNote: "For vidt." })] } }
      : null,
    categories: [{ key: "spam", label: "Spam or fraud" }], feeOre: 49_900, grantWindowDays: 30, maxReplyChars: 10_000, maxNoteChars: 600,
  };
}

/** `Ops.status`: one incident running, one resolved, and a supplier that's down. */
export function statusPage(): StatusPage {
  return {
    at: at(0),
    incidents: { data: [
      { id: "2026-12-27-run", title: "Innlogging henger", severity: "nede", components: ["hub", "norid"], startedAt: at(0.1), resolvedAt: null,
        updates: [{ at: at(0.09), body: "Vi ser på det." }, { at: at(0.02), body: "Fortsatt nede.\n\nNy melding klokka 12." }] },
      { id: "2026-12-01-old", title: "Treg e-post", severity: "redusert", components: [], startedAt: sql(26), resolvedAt: sql(25.9), updates: [] },
    ] },
    dependencies: [{ id: "stripe", name: "Stripe", status: "ok", url: "https://status.stripe.com" }, { id: "norid", name: "Norid", status: "nede", url: "javascript:alert(1)" }],
    severities: [{ id: "nede", label: "Nede" }, { id: "redusert", label: "Redusert" }],
    core: [{ id: "hub", label: "skribb.no" }, { id: "epost", label: "E-post" }],
    dependencyComponents: [{ id: "norid", label: "Norid" }],
    titleMax: 120, bodyMax: 1000,
  };
}

/** `Ops.epost`: a type of mail that's retried too often, one that was given up, a blocked address, and mail that came in. */
export function epost(hours = 24): Email {
  const group = (key: string, sent: number, more: Partial<DeliveryGroup> = {}): DeliveryGroup => ({ key, sent, retried: 0, dead: 0, suppressed: 0, deferred: 0, other: 0, avgLatencyMs: 1200, flagged: false, ...more });
  return {
    at: at(0), windowHours: hours, trend: Array.from({ length: 24 }, (_, i) => (i * 7) % 40),
    delivery: { data: {
      totals: { sent: 900, retried: 100, dead: 2, suppressed: 3, deferred: 0, other: 0 },
      byKind: [group("newsletter", 700, { retried: 100, flagged: true, dead: 2 }), group("login-code", 200)],
      byTenant: [group("fjord", 700, { retried: 100, flagged: true }), group("ukjent", 200)],
      byProvider: [group("gmail.com", 600, { dead: 2 }), group("online.no", 300, { suppressed: 3 })],
      errors: [{ kind: "newsletter", error: "550 mailbox unavailable", count: 7 }],
      byVia: { cloudflare: { sent: 800, costOre: 0 }, ses: { sent: 100, costOre: 85 } },
    } },
    suppressions: { data: { total: 41, recent: [{ email: "fjord@example.com", reason: "hard bounce", firstSeenAt: sql(16), lastSeenAt: sql(1), hits: 3 }] } },
    inbound: { data: [
      { id: "i1", kind: "reply", outcome: "forwarded", handle: "fjord", fromAddress: "leser@example.com", toLocalPart: "svar", errorName: null, createdAt: sql(0.1) },
      { id: "i2", kind: "unknown", outcome: "failed", handle: null, fromAddress: "noen@example.com", toLocalPart: "hei", errorName: "Timeout", createdAt: sql(0.2) },
    ] },
    retentionMonths: 6,
  };
}

/** `Ops.eposter`: the list without an ID, else one mail, or null for one it doesn't have. */
export function eposter({ id, eksempel }: { id?: string; eksempel?: string }): Samples | SampleMail | null {
  const mails: Samples["mails"] = [
    { id: "welcome", label: "Velkommen", lane: "onboarding", to: "skaper", fixtures: [] },
    { id: "monthly-report", label: "Månedsrapport", lane: "nettsted", to: "skaper", fixtures: [{ id: "rolig", label: "En rolig måned" }] },
    { id: "ny", label: "Ny", lane: "framtid", to: "noen", fixtures: [] },
  ];
  if (!id) return { at: at(0), mails };
  if (!mails.some((m) => m.id === id)) return null;
  return { at: at(0), id, eksempel: eksempel ?? "", subject: eksempel ? "En rolig oktober" : "Oktober hos Kari", html: id === "welcome" ? null : "<p>Hei</p>", text: "Hei Kari,\n\nHer er oktober." };
}
