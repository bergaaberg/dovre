/** Health: what stands unhandled, the jobs and queues behind it, the Workers, logins, startup and checks. */
import type { Block } from "../../blocks.ts";
import { ago, count, hours, kroner, millis, plural, share, when } from "../format.ts";
import type { Backlogs, Check, ErrorFeed, Helse, Job, JobState } from "../reports/helse.ts";
import { accountCommand, area, type Cell, type Ctx, flag, metrics, report, safely, table } from "./kit.ts";
import { fleetBlocks, peopleBlocks } from "./health-use.ts";
import { requestChart } from "./traffic.ts";

const JOB_STATE: Record<JobState, Cell> = {
  feiler: { text: "Failing", tone: "bad" },
  aldri: { text: "Never ran", tone: "bad" },
  sen: { text: "Overdue", tone: "warn" },
  ukjent: "Too soon to say",
  ok: { text: "On time", tone: "ok" },
};
const ORDER: JobState[] = ["feiler", "aldri", "sen", "ukjent", "ok"];

/** The checks that disagree, or never ran. */
export const checksNeeding = (checks: readonly Check[]) => checks.filter((c) => c.result?.ok !== true).length;

const Tries = { label: "Tries", num: true, minor: true };

/** One table per kind of failure, and only the kinds there are. */
export function failureTables(ctx: Ctx, feed: ErrorFeed): Block[] {
  const at = (ts: string) => when(ts, ctx.now);
  const some = <T>(rows: readonly T[] | undefined, build: (rows: readonly T[]) => Block): Block[] => (rows && rows.length > 0 ? [build(rows)] : []);
  return [
    ...some(feed.provisioningFailures, (rows) => table("Startups that stopped", ["Publication", "Step", Tries, "Error", { label: "When", minor: true }],
      rows.map((p) => ({ id: p.hostname, command: accountCommand(ctx, { handle: p.handle }), cells: [p.hostname, { text: p.step, tone: "bad" }, count(p.attempts), p.error, at(p.updatedAt)] })))),
    ...some(feed.webhookFailures, (rows) => table("Webhooks that gave up", ["Publication", "Event", "Answer", Tries, { label: "Address", minor: true }, { label: "When", minor: true }],
      rows.map((w, i) => ({ id: `hook-${i}`, cells: [w.title, w.event, { text: `${w.lastStatusCode ?? "No answer"}${w.lastError ? `: ${w.lastError}` : ""}`, tone: "bad" }, count(w.attempts), w.url, at(w.createdAt)] })))),
    ...some(feed.stripeApplyFailures, (rows) => table("Payment events that couldn't be booked", ["Event", "Provider", Tries, "Error", { label: "When", minor: true }],
      rows.map((f) => ({ id: f.eventId, cells: [f.eventId, f.provider, count(f.failCount), f.lastError ?? "No text", at(f.lastFailedAt)] })))),
    ...some(feed.paymentReconcile, (rows) => table("Payments that don't reconcile", ["Payment", { label: "Amount", num: true }, "Error", Tries, "Retrying", { label: "Paid", minor: true }],
      rows.map((p) => ({ id: p.id, cells: [p.providerPaymentId, kroner(p.amountOre), p.lastError ?? "No text", count(p.attempts), p.deadLetteredAt ? { text: "Given up", tone: "bad" } : "Yes", at(p.paidAt)] })))),
    ...some(feed.payoutReconcile, (rows) => table("Payouts that don't reconcile", ["Payout", { label: "Amount", num: true }, "Error", Tries, { label: "When", minor: true }],
      rows.map((p) => ({ id: p.id, cells: [p.providerPayoutId, kroner(p.netOre), p.lastError ?? "No text", count(p.attempts), at(p.createdAt)] })))),
    ...some(feed.transferFailures, (rows) => table("Domain transfers that stopped", ["Domain", "Owner", "Error", Tries, { label: "When", minor: true }],
      rows.map((t) => ({ id: t.displayDomain, cells: [t.displayDomain, t.writerEmail, t.error, count(t.attempts), at(t.updatedAt)] })))),
  ];
}

function jobsTable(jobs: Job[], now: number, window: number): Block {
  const sorted = [...jobs].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || b.errorCount - a.errorCount || a.job.localeCompare(b.job));
  const allowed = (min: number | null | undefined) => (min ? (min < 90 ? `${min} min` : hours(min / 60)) : "—");
  return table(`Jobs, last ${window} hours`, ["Job", "State", "Last ok", { label: "Runs", num: true }, { label: "Errors", num: true }, { label: "Takes", num: true, minor: true }, { label: "May wait", num: true, minor: true }],
    sorted.map((j) => ({
      id: j.job,
      cells: [j.job, JOB_STATE[j.state] ?? "Unknown", ago(j.lastOkAt, now), count(j.okCount + j.errorCount), flag(j.errorCount, count(j.errorCount)), millis(j.avgOkMs), allowed(j.expected?.maxAgeMin)],
    })), "No jobs reported.");
}

/** Queues, quotas and endpoints as one list: what's behind, whose it is, and how far. */
function behindTable(b: Backlogs): Block {
  const lines: { id: string; cells: Cell[] }[] = [];
  const add = (what: string, who: string, state: Cell) => lines.push({ id: `behind-${lines.length}`, cells: [what, who, state] });
  if (b.webhookDueBacklog > 0) add("Webhooks waiting past their time", "Everyone", b.webhookDueBacklog > 25 ? { text: count(b.webhookDueBacklog), tone: "bad" } : count(b.webhookDueBacklog));
  if (b.webhookFailed7d > 0) add("Webhooks given up on this week", "Everyone", count(b.webhookFailed7d));
  for (const j of b.standingJobs) add(j.label, j.detail ?? j.means, { text: `${count(j.value)}, for ${hours(j.standingHours)}`, tone: "warn" });
  for (const q of b.quotaPressure) add("Email quota", `${q.title} (${q.subdomain})`, { text: `${count(q.used)} of ${count(q.allowance)}${q.blocked ? ", sending stopped" : ""}`, tone: q.blocked ? "bad" : "warn" });
  for (const e of b.disabledEndpoints) add("Webhook endpoint switched off", `${e.title}: ${e.url}`, { text: e.detail, tone: "bad" });
  for (const e of b.failingEndpoints) add("Webhook endpoint failing", `${e.title}: ${e.url}`, { text: e.detail, tone: "warn" });
  for (const k of b.apiStuckKeys) add("API write stuck", `${k.title} (${k.subdomain})`, { text: k.keyName, tone: "bad" });
  return table("Falling behind", ["What", "Who", "How far"], lines, "Every queue is keeping up.");
}

function checksTable(h: Helse, now: number): Block {
  const rank = (c: Check) => (c.result?.ok === false ? 0 : c.result ? 2 : 1);
  return table("Nightly checks", ["Check", "Result", "Detail", { label: "Ran", minor: true }],
    [...h.integrity].sort((a, b) => rank(a) - rank(b)).map((c) => ({
      id: c.id,
      cells: [
        c.title,
        !c.result ? { text: "Never ran", tone: "warn" } : c.result.ok ? { text: "Agrees", tone: "ok" } : { text: `${count(c.result.failed)} differ`, tone: "bad" },
        c.result ? c.result.detail : `Compares ${c.compares}`,
        c.result ? ago(c.result.ranAt, now) : "—",
      ],
    })), "No checks reported.");
}

function numbers(h: Helse): Block {
  const fleet = h.fleet && "data" in h.fleet ? h.fleet.data.totals : undefined;
  const auth = h.auth && "data" in h.auth ? h.auth.data.totals : undefined;
  const look = checksNeeding(h.integrity);
  return metrics("Right now", [
    { label: "Standing failures", value: count(h.standing), tone: h.standing > 0 ? "bad" : "ok" },
    { label: "Jobs needing a look", value: count(h.jobsNeeding), tone: h.jobsNeeding > 0 ? "warn" : "ok" },
    { label: "Checks needing a look", value: `${look} of ${h.integrity.length}`, tone: look > 0 ? "warn" : "ok" },
    { label: "Error rate, 24 h", value: fleet ? share(fleet.errors, fleet.requests) : "—", note: fleet ? `${count(fleet.errors)} of ${plural(fleet.requests, "request")}` : "Couldn't be read" },
    auth && auth.verified + auth.failed > 0 && { label: "Logins that worked", value: share(auth.verified, auth.verified + auth.failed), note: `${count(auth.failed)} failed` },
  ]);
}

export function healthBlocks(ctx: Ctx): Block[] {
  const { snap, now } = ctx;
  return report("helse", snap.reports.helse, (h) => [
    ...safely("Right now", () => [numbers(h)]),
    ...area("Standing failures", h.feed, (feed) => failureTables(ctx, feed)),
    ...area("Jobs", h.jobs, (jobs) => [jobsTable(jobs, now, h.cronHours)]),
    ...area("Falling behind", h.backlogs, (b) => [behindTable(b)]),
    ...safely("Requests", () => requestChart(h)),
    ...fleetBlocks(h),
    ...peopleBlocks(h),
    ...safely("Nightly checks", () => [checksTable(h, now)]),
    ...safely("Done by hand", () => [
      table("Done by hand", ["Who", "What", "Outcome", { label: "When", minor: true }],
        h.operatorLog.map((r, i) => ({
          id: `log-${i}`,
          cells: [r.actorEmail ?? r.actorId, `${r.phrase} ${r.targetLabel ?? r.target ?? ""}`, r.outcome === "ok" ? "Done" : { text: r.outcome === "refused" ? "Refused" : "Failed", tone: "warn" }, when(r.createdAt, now)],
        })), "Nothing has been done by hand yet."),
    ]),
  ]);
}
