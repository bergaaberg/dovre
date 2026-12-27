/** Health's second half: the Workers and their errors, then how it is for the people using Skribb. */
import type { Block, LeafBlock } from "../../blocks.ts";
import { count, millis, plural, share } from "../format.ts";
import type { Auth, Helse, Provisioning } from "../reports/helse.ts";
import { area, flag, section, table } from "./kit.ts";

export function fleetBlocks(h: Helse): Block[] {
  return area("Workers", h.fleet, ({ scripts, errors }) => [
    table("Workers", ["Worker", { label: "Requests", num: true }, { label: "Errors", num: true }, { label: "CPU", num: true, minor: true }, { label: "Typical", num: true }, { label: "Slow (p95)", num: true }, { label: "Slowest (p99)", num: true, minor: true }],
      [...scripts].sort((a, b) => Number(b.flagged) - Number(a.flagged) || b.requests - a.requests).map((s) => ({
        id: `${s.script}-${s.scope}`,
        cells: [
          s.scope === "tenant" ? `${s.script} (publications)` : s.script,
          count(s.requests),
          s.errors > 0 ? flag(s.flagged ? 1 : 0, `${count(s.errors)} (${share(s.errors, s.requests)})`) : "0",
          millis(s.avgCpuMs), millis(s.p50WallMs), millis(s.p95WallMs), millis(s.p99WallMs),
        ],
      })), "No traffic measured in this window."),
    ...(errors.length > 0
      ? [table("Most frequent errors", ["Error", "Worker", { label: "Times", num: true }], errors.map((e, i) => ({ id: `err-${i}`, cells: [e.error, e.script, count(e.count)] })))]
      : []),
  ]);
}

const METHOD: Record<string, string> = { otp: "One-time code", passkey: "Passkey", password: "Password", totp: "Two-step code" };
const method = (m: string) => (Object.hasOwn(METHOD, m) ? METHOD[m]! : m);

function logins(a: Auth): Block[] {
  const s = a.signup;
  if (a.funnels.length === 0 && !s?.requested) return [];
  const why = [
    ...a.reasons.map((r) => ({ what: `Login, ${method(r.method).toLowerCase()}`, reason: r.reason, n: r.count })),
    ...(s?.failed ?? []).map((f) => ({ what: "Signup code", reason: f.reason, n: f.count })),
  ].sort((x, y) => y.n - x.n);
  const blocks: LeafBlock[] = [
    table(undefined, ["How", { label: "Asked", num: true, minor: true }, { label: "Got in", num: true }, { label: "Failed", num: true }, { label: "Worked", num: true }], [
      ...a.funnels.map((f) => ({ id: f.method, cells: [method(f.method), f.requested > 0 ? count(f.requested) : "—", count(f.verified), count(f.failed), share(f.verified, f.requested || f.verified + f.failed)] })),
      ...(s && s.requested > 0
        ? [{ id: "signup", cells: ["New account by code", count(s.requested), count(s.verified), count(s.failed.reduce((n, f) => n + f.count, 0)), share(s.verified, s.requested)] }]
        : []),
    ]),
    ...(why.length > 0 ? [table(undefined, ["Why it failed", "Reason", { label: "Times", num: true }], why.map((w, i) => ({ id: `why-${i}`, cells: [w.what, w.reason, count(w.n)] })))] : []),
  ];
  return [section("Logins", s && s.resent > 0 ? `${plural(s.resent, "signup code")} had to be sent again.` : undefined, blocks)];
}

const OUTCOME: Record<string, string> = { succeeded: "Completed", failed: "Failed", skipped: "Skipped" };

function startups({ summary, failures }: Provisioning): Block[] {
  if (summary.total === 0) return [];
  return [
    section("New publications starting up", `${share(summary.successRate, 1)} of ${count(summary.total)} completed, in ${millis(summary.successAvgAgeMs)} on average and ${millis(summary.successMaxAgeMs)} at most.`, [
      table(undefined, ["Outcome", { label: "Times", num: true }, { label: "Skribb's own", num: true, minor: true }],
        summary.buckets.map((b) => ({ id: b.outcome, cells: [Object.hasOwn(OUTCOME, b.outcome) ? OUTCOME[b.outcome]! : b.outcome, count(b.count), count(b.houseCount)] }))),
      ...(failures.length > 0
        ? [table(undefined, ["Failed at", "Error", { label: "Times", num: true }], failures.map((f, i) => ({ id: `step-${i}`, cells: [{ text: f.step, tone: "bad" as const }, f.error, count(f.count)] })))]
        : []),
    ]),
  ];
}

/** Logins, startups, and what broke in the browser or turned people back. Areas not set up in Skribb stay out: Workers says it. */
export function peopleBlocks(h: Helse): Block[] {
  return [
    ...(h.auth ? area("Logins", h.auth, logins) : []),
    ...(h.provisioning ? area("New publications starting up", h.provisioning, startups) : []),
    ...(h.browser ? area("Errors in visitors' browsers", h.browser, (b) => (b.total === 0 ? [] : [
      section("Errors in visitors' browsers", `${plural(b.total, "report")} from ${plural(b.routes, "page")}.`, [
        table(undefined, ["Page", "Error", { label: "Times", num: true }], b.top.map((e, i) => ({ id: `browser-${i}`, cells: [e.route, `${e.name}: ${e.message}`, count(e.count)] }))),
      ]),
    ])) : []),
    ...(h.hubRoutes ? area("Hub calls turned away", h.hubRoutes, (r) => (r.turnedBack + r.failed === 0 ? [] : [
      section("Hub calls turned away", `${count(r.turnedBack)} turned back and ${count(r.failed)} failed, of ${plural(r.calls, "call")}.`, [
        table(undefined, ["Route", "Answers", { label: "Calls", num: true, minor: true }, { label: "Turned away", num: true }],
          r.top.map((t, i) => ({ id: `route-${i}`, cells: [t.route, t.statuses.map((s) => `${s.status} × ${count(s.count)}`).join(", "), count(t.calls), share(t.share, 1)] }))),
      ]),
    ])) : []),
  ];
}
