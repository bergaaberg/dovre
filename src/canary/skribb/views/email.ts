/** Skribb's email: how it gets delivered, who it's no longer sent to, what came in, and every mail it sends as a sample. */
import { type Block, BLOCK_LIMITS, type LeafBlock } from "../../blocks.ts";
import { clock, count, day, kroner, millis, plural, share, timeOf, when } from "../format.ts";
import { type Delivery, type DeliveryGroup, type Email, EMAIL_WINDOWS, type EmailWindow, type Inbound, type Sample, type SampleMail, type Samples } from "../reports/epost.ts";
import { sanitizeOpsText } from "../types.ts";
import { field } from "./customer.ts";
import { accountCommand, area, type Cell, chart, type Ctx, customerCommand, failed, flag, metrics, safely, tabCommand, table } from "./kit.ts";
import { letter, type RecordView } from "./mailbox.ts";

export const SAMPLES = "packs skribb samples";

export const unreadEmail = (why: string): LeafBlock => failed("Email", why);

const windowCommand = (w: EmailWindow) => (w === "day" ? tabCommand("email") : `packs skribb email ${w}`);

function trend(e: Email): LeafBlock[] {
  const at = timeOf(e.at);
  const { trend: sent, windowHours: window } = e;
  if (!sent || sent.length < 2 || at === null) return [];
  // Skribb leaves out hours and days with no mail, so only a full window can be put on the clock.
  const step = [1, 24].find((h) => sent.length === window / h || sent.length === window / h + 1);
  const labels = sent.map((_, i) => {
    if (!step) return `Point ${i + 1}`;
    const ms = at - (sent.length - 1 - i) * step * 3_600_000;
    return step === 24 ? day(new Date(ms).toISOString(), at) : clock(Math.floor(ms / 3_600_000) * 3_600_000);
  });
  return chart("Mail sent", "sparkline", labels, "Sent", sent);
}

function groupTable(title: string, head: string, groups: readonly DeliveryGroup[], command?: (key: string) => string | undefined): LeafBlock {
  return table(title, [head, { label: "Sent", num: true }, { label: "Retried", num: true }, { label: "Given up", num: true }, { label: "Retries", num: true, minor: true }, { label: "Blocked", num: true, minor: true }, { label: "Deferred", num: true, minor: true }, { label: "Unknown", num: true, minor: true }, { label: "Takes", num: true, minor: true }],
    groups.map((g) => ({
      id: g.key, command: command?.(g.key),
      cells: [g.key, count(g.sent), { text: share(g.retried, g.sent + g.retried), ...(g.flagged ? { tone: "warn" as const } : {}) }, flag(g.dead, count(g.dead)), count(g.retried), count(g.suppressed), count(g.deferred), count(g.other), millis(g.avgLatencyMs)],
    })), "Nothing in this window.");
}

function delivery(ctx: Ctx, e: Email, d: Delivery): Block[] {
  const t = d.totals;
  if (t.sent + t.retried + t.dead + t.suppressed + t.deferred + t.other === 0) return [{ kind: "properties", title: "Delivery", fields: [field("Sent", "No mail in this window")] }];
  const { cloudflare, ses } = d.byVia;
  return [
    metrics("Delivery", [
      { label: "Sent", value: count(t.sent) },
      { label: "Retried", value: count(t.retried), note: share(t.retried, t.sent + t.retried) },
      { label: "Given up", value: count(t.dead), ...(t.dead > 0 ? { tone: "bad" as const } : {}) },
      { label: "To a blocked address", value: count(t.suppressed) },
      { label: "Deferred", value: count(t.deferred), note: "Over the daily quota" },
      ...(t.other > 0 ? [{ label: "Unknown outcome", value: count(t.other) }] : []),
      { label: "Through Cloudflare", value: count(cloudflare.sent), note: `About ${kroner(cloudflare.costOre)}` },
      { label: "Through SES", value: count(ses.sent), note: `About ${kroner(ses.costOre)}` },
    ]),
    ...trend(e),
    ...(d.errors.length > 0
      ? [table("Commonest errors", ["Error", "Mail", { label: "Times", num: true }], d.errors.map((x, i) => ({ id: `error-${i}`, cells: [x.error, x.kind, count(x.count)] })))]
      : []),
    groupTable("By type of mail", "Mail", d.byKind),
    groupTable("By publication", "Publication", d.byTenant, (handle) => accountCommand(ctx, { handle })),
    groupTable("By the recipient's provider", "Provider", d.byProvider),
  ];
}

const KIND: Record<string, string> = { unsubscribe: "Unsubscribe", reply: "Reply", unknown: "Unknown recipient" };
const OUTCOME: Record<string, Cell> = { forwarded: "Forwarded", rejected: "Rejected" };
function outcome(r: Inbound): Cell {
  return Object.hasOwn(OUTCOME, r.outcome) ? OUTCOME[r.outcome]! : { text: r.errorName ? `Failed: ${r.errorName}` : "Failed", tone: "bad" };
}

export function emailBlocks(ctx: Ctx, e: Email, open: EmailWindow): Block[] {
  const { now } = ctx;
  return [
    { kind: "tabs", title: "Window", items: EMAIL_WINDOWS.map((w) => ({ label: w.label, command: windowCommand(w.id), active: w.id === open })) },
    ...area("Delivery", e.delivery, (d) => delivery(ctx, e, d)),
    ...area("Blocked addresses", e.suppressions, (list) => [
      table(list.total > list.recent.length ? `Blocked addresses, the latest ${count(list.recent.length)} of ${count(list.total)}` : "Blocked addresses",
        ["Address", "Why", { label: "Skipped", num: true }, { label: "Last", minor: true }, { label: "First", minor: true }],
        list.recent.map((s) => ({ id: s.email, command: customerCommand(s.email), cells: [s.email, s.reason, count(s.hits), when(s.lastSeenAt, now), when(s.firstSeenAt, now)] })), "No addresses are blocked."),
      {
        kind: "properties",
        title: "About the blocked list",
        fields: [
          field("What it does", "Skribb skips these addresses before sending. Open one to unblock it."),
          field("Cloudflare", "Keeps a list of its own. If the address is on that too, the next mail is rejected and it comes back here."),
          field("Kept for", `${plural(e.retentionMonths, "month")} after the last attempt`),
        ],
      },
    ]),
    ...area("Came in", e.inbound, (rows) => [
      table("Came in to skribb.no", ["To", "Outcome", "From", { label: "What", minor: true }, { label: "When", minor: true }],
        rows.map((r) => ({
          id: r.id, command: r.handle ? accountCommand(ctx, { handle: r.handle }) : undefined,
          cells: [`${r.toLocalPart}@skribb.no${r.handle ? ` (${r.handle})` : ""}`, outcome(r), r.fromAddress, Object.hasOwn(KIND, r.kind) ? KIND[r.kind]! : r.kind, when(r.createdAt, now)],
        })), "Nothing in this window."),
    ]),
    { kind: "properties", title: "The mails themselves", fields: [field("Samples", "Every mail Skribb sends, from made-up facts", { command: SAMPLES })] },
  ];
}

const LANES: Record<string, string> = {
  onboarding: "Onboarding", konto: "Account", betaling: "Billing", grenser: "Limits", butikk: "Shop", nettsted: "Website", domene: "Domains", leser: "Readers", drift: "Operator",
};
const AUDIENCES: Record<string, string> = { skaper: "Writer", leser: "Reader", kjøper: "Buyer", besøkende: "Visitor", drift: "Operator" };
const named = (names: Record<string, string>, key: string) => (Object.hasOwn(names, key) ? names[key]! : key);

const usable = (id: string) => /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id);
const sampleCommand = (id: string, example = "") => (usable(id) && (!example || usable(example)) ? `packs skribb sample ${id}${example ? ` --example ${example}` : ""}` : undefined);

export function samplesView({ mails }: Samples): RecordView {
  const lanes = new Map<string, Sample[]>();
  for (const m of mails) lanes.set(m.lane, [...(lanes.get(m.lane) ?? []), m]);
  return {
    title: "Every mail Skribb sends",
    summary: `${plural(mails.length, "mail")}, written from made-up facts. Nothing is sent from here.`,
    blocks: safely("Every mail", () => [
      ...[...lanes].slice(0, BLOCK_LIMITS.maxBlocks - 1).map(([lane, list]) =>
        table(named(LANES, lane), ["Mail", "To", { label: "Examples", num: true, minor: true }], list.map((m) => ({ id: m.id, command: sampleCommand(m.id), cells: [m.label, named(AUDIENCES, m.to), count(m.fixtures.length + 1)] })))),
      { kind: "properties", title: "Back", fields: [field("Email", "Delivery and blocked addresses", { command: tabCommand("email") })] },
    ]),
    actions: [],
  };
}

export function sampleView(mail: SampleMail, entry: Sample | undefined): RecordView {
  const examples = [{ id: "", label: "Default" }, ...(entry?.fixtures ?? [])].slice(0, BLOCK_LIMITS.maxTabs)
    .flatMap((f) => {
      const command = sampleCommand(mail.id, f.id);
      return command ? [{ label: sanitizeOpsText(f.label, 60), command, active: f.id === mail.eksempel }] : [];
    });
  return {
    title: sanitizeOpsText(entry?.label ?? mail.id, 110),
    summary: "Written from made-up facts",
    blocks: safely("Mail", () => [
      ...(examples.length > 1 ? [{ kind: "tabs" as const, title: "Examples", items: examples }] : []),
      {
        kind: "properties",
        title: "The mail",
        fields: [
          field("Subject", mail.subject),
          ...(entry ? [field("To", named(AUDIENCES, entry.to))] : []),
          field("Sent as", mail.html === null ? "Text only" : "A designed mail, with this text for those who can't show it"),
          field("All mails", "Every mail Skribb sends", { command: SAMPLES }),
        ],
      },
      { kind: "stream", id: "text", title: "The text", variant: "thread", entries: [{ id: "text", role: "assistant", label: "Skribb", text: letter(mail.text) }] },
    ]),
    actions: [],
  };
}
