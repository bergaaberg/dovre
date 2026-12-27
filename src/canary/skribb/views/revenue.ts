/** Revenue: MRR and what moved it, what it's made of, trials, who pays, and the billing events. */
import type { Block } from "../../blocks.ts";
import { count, day, kroner, monthLabel, plural, share, signedCount, signedKroner, when } from "../format.ts";
import { dataOf } from "../reports/area.ts";
import type { Billing, Inntekt, MovementKind, MovementTotals, Mrr, MrrLedger, Trials } from "../reports/inntekt.ts";
import { accountCommand, area, type Cell, chart, type Ctx, metrics, report, safely, section, table } from "./kit.ts";

const KINDS: { id: MovementKind; label: string }[] = [
  { id: "new", label: "Started" },
  { id: "reactivation", label: "Came back" },
  { id: "expansion", label: "Upgraded" },
  { id: "contraction", label: "Downgraded" },
  { id: "churn", label: "Stopped" },
];
const kindLabel = (k: MovementKind) => KINDS.find((x) => x.id === k)?.label ?? k;
const started = (t: MovementTotals) => t.kinds.new.count + t.kinds.reactivation.count;
const span = (hours: number) => (hours >= 48 ? `${Math.round(hours / 24)} days` : `${hours} h`);

function numbers(p: Inntekt): Block {
  const mrr = dataOf(p.mrr);
  const ledger = dataOf(p.ledger);
  const payers = dataOf(p.accounts);
  const errors = dataOf(p.billing)?.health.error;
  const w = ledger?.window;
  const before = ledger?.before;
  const than = (n: number, b: number) => `${signedCount(n - b)} on the ${span(p.windowHours)} before`;
  return metrics("Right now", [
    { label: "MRR", value: mrr ? kroner(mrr.totalMrrOre) : "—", note: mrr ? (w ? `${signedKroner(w.netOre)} in ${span(p.windowHours)}` : "Billed subscriptions") : "Couldn't be read" },
    { label: "Paying accounts", value: payers ? count(payers.length) : "—", note: !payers ? "Couldn't be read" : mrr && payers.length > 0 ? `${kroner(Math.round(mrr.totalMrrOre / payers.length / 100) * 100)} each on average` : "None yet" },
    w && before && { label: "Started paying", value: count(started(w)), note: than(started(w), started(before)) },
    w && before && { label: "Stopped paying", value: count(w.kinds.churn.count), note: than(w.kinds.churn.count, before.kinds.churn.count) },
    mrr && { label: "On trial", value: count(mrr.trialCount) },
    errors !== undefined && errors > 0 && { label: "Billing events that failed", value: count(errors), tone: "bad" as const, note: `In ${span(p.windowHours)}` },
  ]);
}

function ledgerBlocks(ctx: Ctx, ledger: MrrLedger | null, hours: number): Block[] {
  if (!ledger) return [section("How MRR moved", "Skribb's nightly job writes the history. It hasn't run yet, so there's none to show.", [])];
  // Months before the history starts are unknown, not zero.
  const from = (ledger.historyFrom ?? ledger.startedAt).slice(0, 7);
  const months = ledger.months.filter((m) => m.month >= from);
  const kind = (t: MovementTotals, ...ids: MovementKind[]): Cell => {
    const n = ids.reduce((sum, k) => sum + t.kinds[k].count, 0);
    return n === 0 ? "—" : `${count(n)} (${signedKroner(ids.reduce((sum, k) => sum + t.kinds[k].ore, 0))})`;
  };
  return [
    ...chart("MRR at the end of each month", "columns", months.map((m) => monthLabel(m.month)), "MRR", months.map((m) => Math.round(m.endOre / 100)), "NOK"),
    section("Month by month", ledger.backfilledFromStripe ? `Before ${day(ledger.startedAt, ctx.now)} it's rebuilt from Stripe at today's prices, so earlier plan changes don't show.` : `The history starts ${day(ledger.startedAt, ctx.now)}.`, [
      table(undefined, ["Month", { label: "MRR", num: true }, { label: "Net", num: true }, { label: "Started", num: true }, { label: "Upgraded", num: true, minor: true }, { label: "Downgraded", num: true, minor: true }, { label: "Stopped", num: true }],
        [...months].reverse().map((m) => ({
          id: m.month,
          cells: [monthLabel(m.month), kroner(m.endOre), signedKroner(m.totals.netOre), kind(m.totals, "new", "reactivation"), kind(m.totals, "expansion"), kind(m.totals, "contraction"), kind(m.totals, "churn")],
        }))),
    ]),
    table(`Who moved it, last ${span(hours)}`, ["Account", "What", { label: "From", num: true, minor: true }, { label: "To", num: true, minor: true }, { label: "Change", num: true }, "When"],
      ledger.recent.map((m, i) => ({
        id: `move-${i}`,
        command: accountCommand(ctx, { id: m.writerId }),
        cells: [m.name ?? m.handle ?? "A deleted account", kindLabel(m.kind), kroner(m.fromOre), kroner(m.toOre), signedKroner(m.toOre - m.fromOre), when(m.at, ctx.now)],
      })), "Nobody started, changed or stopped paying."),
  ];
}

function madeOf(mrr: Mrr): Block[] {
  const part = (id: string, name: string, how: string, ore: number) => ({ id, cells: [name, how, kroner(ore), share(ore, mrr.totalMrrOre)] });
  const said = (bits: [number, string][]) => bits.filter(([n]) => n > 0).map(([n, what]) => `${count(n)} ${what}`).join(" · ") || "None";
  const lines = [
    ...mrr.plans.map((p) => part(`plan-${p.plan}`, p.name, said([[p.monthlyCount, "monthly"], [p.yearlyCount, "yearly"], [p.trialCount, "on trial"], [p.grantCount, "granted"], [p.plan === "mer" ? (mrr.accountPackages?.count ?? 0) : 0, "for a whole account"]]), p.mrrOre)),
    ...(mrr.domains.payingCount + mrr.domains.includedCount > 0 ? [part("domains", "Domains", said([[mrr.domains.payingCount, "paid yearly"], [mrr.domains.includedCount, "included in a plan"]]), mrr.domains.mrrOre)] : []),
    ...(mrr.addonCount > 0 ? [part("addons", "Email add-ons", said([[mrr.addonCount, "running"]]), mrr.addonMrrOre)] : []),
  ];
  const out = [
    mrr.grantCount > 0 ? `${plural(mrr.grantedAccountCount, "account")} on a plan given by hand ${mrr.grantedAccountCount === 1 ? "isn't" : "aren't"} billed.` : "",
    mrr.deletedWriterCount > 0 ? `${plural(mrr.deletedWriterCount, "subscription")} left out because the account is being deleted.` : "",
  ].filter(Boolean).join(" ");
  return [section("What MRR is made of", out || undefined, [table(undefined, ["Part", "Subscriptions", { label: "MRR", num: true }, { label: "Share", num: true }], lines, "No paid subscriptions yet.")])];
}

function trialBlocks(ctx: Ctx, t: Trials): Block[] {
  const converted = t.cohorts.reduce((n, c) => n + c.converted, 0);
  const ended = converted + t.cohorts.reduce((n, c) => n + c.lapsed, 0);
  return [
    section("Trials", ended > 0 ? `${share(converted, ended)} of the trials that have ended became paying (${count(converted)} of ${count(ended)}).` : "No trial has ended yet.", [
      table("By the month they started", ["Month", { label: "Started", num: true }, { label: "Paying", num: true }, { label: "On trial", num: true }, { label: "Lapsed", num: true }],
        [...t.cohorts].reverse().filter((c) => c.started > 0).map((c) => ({ id: c.month, cells: [monthLabel(c.month), count(c.started), count(c.converted), count(c.onTrial), count(c.lapsed)] })), "No trials started in the last six months."),
      table(`Ending in the next ${t.endingDays} days`, ["Account", "Plan", "Ends"],
        t.ending.map((e, i) => ({ id: `ending-${i}`, command: accountCommand(ctx, { id: e.writerId }), cells: [e.name || e.handle, e.plan, day(e.endsAt, ctx.now)] })), "None."),
    ]),
  ];
}

const SCOPE: Record<string, string> = { connect: "Creators", platform: "Skribb" };

function billingBlocks(b: Billing, hours: number): Block[] {
  const checkouts = (kind: string) => b.kinds.filter((k) => k.kind === `pakke.checkout.${kind}`).reduce((n, k) => n + k.count, 0);
  const opened = checkouts("opened");
  const note = [
    `${kroner(b.revenueOre)} net from ${plural(b.totalEvents, "event")}.`,
    `${count(b.health.applied)} applied, ${count(b.health.replay)} repeated, ${count(b.health.deferred)} waiting, ${count(b.health.error)} failed.`,
    opened > 0 ? `${plural(opened, "package checkout")} opened, ${count(checkouts("expired"))} left unfinished.` : "",
  ].filter(Boolean).join(" ");
  return [section(`Billing events, last ${span(hours)}`, note, [
    table(undefined, ["Event", "Money to", { label: "Times", num: true }, { label: "Amount", num: true }],
      b.kinds.map((k, i) => ({ id: `kind-${i}`, cells: [k.kind, Object.hasOwn(SCOPE, k.scope) ? SCOPE[k.scope]! : k.scope, count(k.count), k.revenueOre === 0 ? "—" : kroner(k.revenueOre)] })), "No billing events."),
  ])];
}

export function revenueBlocks(ctx: Ctx): Block[] {
  return report("inntekt", ctx.snap.reports.inntekt, (p) => [
    ...safely("Right now", () => [numbers(p)]),
    ...area("How MRR moved", p.ledger, (l) => ledgerBlocks(ctx, l, p.windowHours)),
    ...area("What MRR is made of", p.mrr, madeOf),
    ...area("Paying accounts", p.accounts, (rows) => [
      table("Paying accounts", ["Account", "Pays for", { label: "MRR", num: true }, "Since"],
        [...rows].sort((a, b) => b.mrrOre - a.mrrOre).map((a) => ({
          id: a.writerId,
          command: accountCommand(ctx, { id: a.writerId }),
          cells: [a.name || a.handle, a.parts.map((x) => (a.parts.length > 1 ? `${x.label} ${kroner(x.mrrOre)}` : x.label)).join(", "), kroner(a.mrrOre), day(a.since, ctx.now)],
        })), "Nobody pays yet."),
    ]),
    ...area("Trials", p.trials, (t) => trialBlocks(ctx, t)),
    ...area("Billing events", p.billing, (b) => billingBlocks(b, p.windowHours)),
  ]);
}
