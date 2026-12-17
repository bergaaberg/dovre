/** Today: the briefing, the horizon, red branches, and the live layer that keeps it current. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { html } from "hono/html";
import { eyebrow, greeting, isoWeek, lede, glance } from "../src/home/brief.ts";
import { currentTz, hostZone, resetWhen, setWhen, validZone } from "../src/when.ts";
import { horizon, nightIn, peaks, rng, sunTimes } from "../src/home/horizon.ts";
import { createHub, signature, throttle } from "../src/live.ts";
import { type Need, needsOf } from "../src/home/needs.ts";
import { quietAt, quietLabel } from "../src/quiet.ts";
import { DEFAULT_POLICY, type Note, createNotifier, createRinger, noteOf, policyOf, toastXml } from "../src/notify.ts";
import { failedRunOf, failedRuns, loadRedBranches } from "../src/sources/ghe.ts";
import { H, assertInert, deploy, fakeGhe, move, note, pr, snapshot } from "./helpers.ts";
import { feedOf } from "../src/home/feed.ts";
import { homePage, prStats } from "../src/pages/home.ts";
import { prBody } from "../src/pages/inline.ts";

const at = (iso: string) => Date.parse(iso);
const text = (bits: ReturnType<typeof lede>) => bits.map((s) => s.map((b) => (typeof b === "string" ? b : b.code ? `\`${b.code}\`` : b.text)).join("")).join(" ");

test("the greeting follows the hour in both English and Norwegian across all bands", () => {
  // English (default)
  assert.equal(greeting(at("2026-10-22T03:00:00Z"), { tz: "UTC" }), "Good night");
  assert.equal(greeting(at("2026-10-22T07:00:00Z"), { tz: "UTC" }), "Good morning");
  assert.equal(greeting(at("2026-10-22T12:00:00Z"), { tz: "UTC" }), "Good afternoon");
  assert.equal(greeting(at("2026-10-22T18:00:00Z"), { tz: "UTC" }), "Good evening");
  assert.equal(greeting(at("2026-10-22T23:30:00Z"), { tz: "UTC" }), "Good night");

  // Norwegian
  assert.equal(greeting(at("2026-10-22T03:00:00Z"), { tz: "UTC", lang: "no" }), "God natt");
  assert.equal(greeting(at("2026-10-22T07:00:00Z"), { tz: "UTC", lang: "no" }), "God morgen");
  assert.equal(greeting(at("2026-10-22T12:00:00Z"), { tz: "UTC", lang: "no" }), "God dag");
  assert.equal(greeting(at("2026-10-22T18:00:00Z"), { tz: "UTC", lang: "no" }), "God kveld");
  assert.equal(greeting(at("2026-10-22T23:30:00Z"), { tz: "UTC", lang: "no" }), "God natt");
});

test("a non-Oslo zone moves the hour and date line, and an empty or invalid zone falls back to this machine's", () => {
  const t = at("2026-10-22T07:42:00Z");
  // Same instant, different local hours
  assert.equal(greeting(t, { tz: "America/New_York" }), "Good night"); // 03:42 EDT
  assert.match(eyebrow(t, "America/New_York"), /03:42/);

  assert.equal(greeting(t, { tz: "UTC" }), "Good morning"); // 07:42 UTC
  assert.match(eyebrow(t, "UTC"), /07:42/);

  assert.equal(greeting(t, { tz: "Europe/Oslo" }), "Good morning"); // 09:42 CEST
  assert.match(eyebrow(t, "Europe/Oslo"), /09:42/);

  assert.equal(greeting(t, { tz: "Asia/Tokyo" }), "Good afternoon"); // 16:42 JST
  assert.match(eyebrow(t, "Asia/Tokyo"), /16:42/);

  assert.equal(isoWeek(at("2027-01-01T12:00:00Z"), "UTC"), 53);

  // No setting: this machine's zone (a Worker's is UTC). An invalid one: the same, with a log line.
  const logs: string[] = [];
  assert.equal(validZone(""), hostZone());
  assert.equal(validZone(undefined), hostZone());
  const fallback = validZone("Mars/Olympus_Mons", (m) => logs.push(m));
  assert.equal(fallback, hostZone());
  assert.equal(logs[0], `invalid timezone "Mars/Olympus_Mons", falling back to ${hostZone()}`);
  resetWhen();
  assert.equal(currentTz(), hostZone());

  // Setting the default through setWhen works and resets cleanly
  setWhen({ tz: "Europe/Oslo", lang: "no" });
  assert.equal(greeting(t), "God morgen");
  resetWhen();
  assert.equal(greeting(t, { tz: "UTC" }), "Good morning");
});

test("the briefing says what needs me in sentences, the packs' between deploys and red builds, and leaves out leftover deploys", () => {
  const s = snapshot({
    deploys: { ok: true, value: [deploy({ id: 1 }), deploy({ id: 2 }), deploy({ id: 3 })] },
    changelogs: new Map([[3, { ok: true, value: { repo: "ACME/a", env: "prod", prodSha: "x", prodAt: "", head: "x", commits: 0, files: 0, additions: 0, deletions: 0, changes: [], compareUrl: "" } }]]),
    prs: { ok: true, value: { mine: [pr({ checks: "FAILURE" }), pr({ number: 2, checks: "FAILURE" })], review: [] } },
    red: [{ repo: "ACME/shop-api", branch: "main", workflow: "Build", failures: 45, since: "2026-10-22T07:36:00Z", url: "https://acme.ghe.com/x" }],
  });
  const app = [{ text: "one agent", href: "#agents", tone: "warn" as const }, " wants your OK for ", { text: "", href: "", code: "dotnet test" }, "."];
  assert.equal(text(lede(s, [app])), "Two deploys wait for your approval. One agent wants your OK for `dotnet test`. The build is red on shop-api main. Two PRs have red builds. No reviews waiting.");
  const compact = snapshot({
    ...s,
    prs: { ok: true, value: { mine: [pr({ repo: "ACME/shop-api", branch: "main", checks: "FAILURE" }), pr({ number: 2, branch: "other", checks: "ERROR" })], review: [pr()] } },
  });
  assert.equal(
    text(lede(compact, [app, [], ["Support tickets are waiting."], ["A third pack has news."]], { compact: true })),
    "Two deploys wait for your approval. One agent wants your OK for `dotnet test`. Support tickets are waiting. The build is red on shop-api main. One PR has a red build.",
  );
  assert.equal(text(lede(snapshot(), [app])), "One agent wants your OK for `dotnet test`. No reviews waiting.", "a pack's sentence is something that needs me");
  assert.equal(text(lede(snapshot())), "Nothing needs you. No reviews waiting.");
  assert.match(text(lede(snapshot({ prs: { ok: true, value: { mine: [], review: [pr()] } } }))), /One review waits on you\./);
  const red = (workflow: string, repo = "ACME/shop-api") => ({ repo, branch: "main", workflow, failures: 1, since: "2026-10-22T07:36:00Z", url: "https://acme.ghe.com/x" });
  assert.match(text(lede(snapshot({ red: [red("Build"), red("Deploy")] }))), /The build is red on shop-api main\./, "two workflows on one branch name it once");
  assert.match(text(lede(snapshot({ red: [red("Build"), red("Deploy"), red("Build", "ACME/web")] }))), /Builds are red on shop-api main and web main\./);
});

test("the glance counts the last day's merges and releases (the packs add their own numbers)", () => {
  const s = snapshot({ moves: { ok: true, value: [move({ verb: "merged" }), move({ verb: "released" }), move({ verb: "opened" })] } });
  assert.deepEqual(glance(s), { merged: 1, released: 1 });
});

test("the sun over Oslo: on 22 October, noon near 13:00 summer time and about 9 h 38 min of day", () => {
  const t = sunTimes(at("2026-10-22T10:00:00Z"))!;
  const local = (ms: number) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Oslo", hour: "2-digit", minute: "2-digit" }).format(ms);
  assert.match(local(t.rise), /^08:1/);
  assert.match(local(t.set), /^17:(4|5)/);
  assert.ok(Math.abs((t.set - t.rise) / 60e3 - 578) < 10, "day length");
  assert.equal(sunTimes(at("2026-06-21T10:00:00Z"), 78.2, 15.6), null, "midnight sun in Longyearbyen");
  const night = nightIn(at("2026-10-21T07:42:00Z"), at("2026-10-22T07:42:00Z"))!;
  assert.ok(night.from < night.to && night.to > at("2026-10-22T05:00:00Z"));
});

test("peaks name the busiest stretches of people's work, apart from each other", () => {
  const now = at("2026-10-22T08:00:00Z");
  const t0 = now - 86400e3;
  const burst = (center: number, n: number, verb = "merged") => Array.from({ length: n }, (_, i) => move({ at: new Date(center + i * 60e3).toISOString(), verb }));
  const moves = [...burst(t0 + 3 * 3600e3, 8), ...burst(t0 + 3 * 3600e3 + 20 * 60e3, 3, "released"), ...burst(t0 + 20 * 3600e3, 5, "opened")];
  const p = peaks(moves, t0, now, "ola-nordmann");
  assert.equal(p.length, 2);
  assert.match(p[0]!.line, /8 merged · 3 released/);
  assert.ok(p[1]!.at > p[0]!.at);
});

test("the horizon draws the same ridge for the same day, and text in it stays text", async () => {
  const now = at("2026-10-22T08:00:00Z");
  const s = { moves: [move({ actor: H, title: H, verb: "merged", at: "2026-10-22T06:00:00Z" })], deploys: [deploy({ repo: `ACME/${H}` })], lanes: [{ label: H, legend: H, marks: [{ at: now - 3600e3, size: 99, title: H }, { at: now, live: true, title: H }] }], me: "x", now };
  const a = String(await horizon(s));
  assert.equal(a, String(await horizon(s)));
  assertInert("horizon", a);
  assert.match(a, /<svg class="hz"/);
  assert.equal((a.match(/class="hz-mark/g) ?? []).length, 2, "a pack's row: one mark at its time, one live at the right");
  assert.ok(String(horizon({ ...s, lanes: [] })).length < a.length);
  const r = rng(1);
  assert.notEqual(r(), r());
});

test("red branches: failure notices are only candidates; the newest finished run decides", async () => {
  assert.deepEqual(failedRunOf("Build, test and deploy 🚀 workflow run failed for main branch"), { workflow: "Build, test and deploy 🚀", branch: "main" });
  assert.equal(failedRunOf("Something else"), null);
  const notes = [note({ reason: "ci_activity", repo: "ACME/a", title: "Build workflow run failed for main branch" }), note({ reason: "ci_activity", repo: "ACME/a", title: "Build workflow run failed for main branch", updatedAt: "2026-10-22T05:00:00Z" }), note({ reason: "ci_activity", repo: "ACME/b", title: "Build workflow run failed for main branch" })];
  assert.equal(failedRuns(notes).find((c) => c.repo === "ACME/a")!.failures, 2);
  const { ghe } = fakeGhe({
    "GET /repos/ACME/a/actions/runs?branch=main&status=completed&per_page=20": { workflow_runs: [{ name: "Build", conclusion: "failure", status: "completed", html_url: "https://acme.ghe.com/ACME/a/actions/runs/1" }] },
    "GET /repos/ACME/b/actions/runs?branch=main&status=completed&per_page=20": { workflow_runs: [{ name: "Build", conclusion: "success", status: "completed", html_url: "u" }] },
  });
  const red = await loadRedBranches(ghe, notes);
  assert.deepEqual(red.map((r) => [r.repo, r.failures]), [["ACME/a", 2]]);
});

test("the hub tells everyone listening; a listener that throws doesn't stop the rest", () => {
  const hub = createHub(() => 5);
  const got: string[][] = [];
  const off = hub.subscribe(() => {
    throw new Error("x");
  });
  hub.subscribe((c) => got.push(c.topics));
  hub.publish(["snapshot"]);
  off();
  assert.equal(hub.size(), 1);
  assert.deepEqual(got, [["snapshot"]]);
});

test("the hub knows how many open pages can show a notification themselves (the rest get a Windows toast)", () => {
  const hub = createHub();
  hub.subscribe(() => {});
  assert.equal(hub.notifiers(), 0, "a page without permission doesn't count");
  const off = hub.subscribe(() => {}, { notifies: true });
  assert.equal(hub.notifiers(), 1);
  off();
  assert.equal(hub.notifiers(), 0);
  assert.equal(hub.size(), 1);
});

test("throttle: first call at once, then the latest at most once per window", async () => {
  const calls: number[] = [];
  const t = throttle((n: number) => calls.push(n), 40);
  t(1);
  t(2);
  t(3);
  await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual(calls, [1, 3]);
});

test("notifications: the first look is silent; then only new things that ring under the policy, each once", () => {
  const n = createNotifier();
  const need = (key: string, ring?: Need["ring"], kind: Need["kind"] = "review"): Need => ({ kind, key, ring, rank: 0, at: 0, title: "t", href: "/prs", tone: "accent" });
  assert.deepEqual(n.observe([need("review:a", "review")]), []);
  assert.deepEqual(n.observe([need("review:a", "review")]), []);
  const fresh = n.observe([need("review:a", "review"), need("review:b", "review"), need("mention:1", "mention", "mention"), need("agents:s:idle:1", undefined, "pack"), need("deploy:ACME/x:Deploy", "deploy", "deploy")]);
  assert.deepEqual(fresh.map((x) => x.tag), ["review:b", "deploy:ACME/x"], "mentions are off by default; an idle agent never rings");
  assert.equal(fresh[0]!.url, "/prs");
  assert.deepEqual(n.observe([need("x:1", "review")], { ...DEFAULT_POLICY, kinds: { ...DEFAULT_POLICY.kinds, review: false } }), [], "a kind switched off stays quiet");
  assert.equal(noteOf({ ...need("ci:x", "ci"), href: "https://acme.ghe.com/x" }).url, undefined, "only this app's own pages open from a note");
  const off = new Set(["shop-drift"]);
  assert.deepEqual(n.observe([need("shop:d:1", "shop-drift", "pack")], DEFAULT_POLICY, off), [], "a pack's kind that starts off stays quiet");
  const on = { ...DEFAULT_POLICY, kinds: { ...DEFAULT_POLICY.kinds, "shop-drift": true } };
  assert.deepEqual(n.observe([need("shop:d:2", "shop-drift", "pack")], on, off).map((x) => x.title), ["t"], "until I switch it on");
});

test("a newer deploy run superseding the last doesn't ring (agents need me through the agents pack, its own test)", () => {
  const n = createNotifier();
  const base = snapshot({ deploys: { ok: true, value: [deploy({ id: 1 })] } });
  n.observe(needsOf(base));
  const later = snapshot({ deploys: { ok: true, value: [deploy({ id: 2, superseded: [deploy({ id: 1 })] })] } });
  assert.deepEqual(n.observe(needsOf(later)), []);
});

test("the ringer: the first note at once, the rest of a burst as one; quiet hours hold everything", () => {
  const delivered: Note[][] = [];
  let timer: (() => void) | undefined;
  let policy = { ...DEFAULT_POLICY, bundleSec: 45 };
  let now = at("2026-10-22T08:00:00Z"); // Thursday 10:00 in Oslo
  const r = createRinger({ deliver: (x) => delivered.push(x), policy: () => policy, now: () => now, setTimer: (fn) => (timer = fn) });
  const note = (t: string): Note => ({ title: t, tag: t });
  r.ring([note("a"), note("b")]);
  r.ring([note("c")]);
  assert.deepEqual(delivered.map((d) => d.map((x) => x.title)), [["a"]]);
  timer!();
  assert.deepEqual(delivered[1]!.map((x) => x.title), ["2 more things need you"]);
  assert.equal(delivered[1]![0]!.body, "b · c");
  policy = { ...policy, quiet: { from: 17, to: 8, weekends: true } };
  now = at("2026-10-24T10:00:00Z"); // Saturday
  r.ring([note("d")]);
  assert.equal(delivered.length, 2);
  assert.equal(r.log()[0]!.held, "quiet");
  assert.equal(quietAt(policy.quiet, at("2026-10-22T14:59:00Z"), "Europe/Oslo"), false, "16:59 on a Thursday in Oslo");
  assert.equal(quietAt(policy.quiet, at("2026-10-22T15:01:00Z"), "Europe/Oslo"), true, "17:01");
  assert.equal(quietAt({ from: 22, to: 7 }, at("2026-10-22T05:30:00Z"), "UTC"), true, "across midnight");
  assert.equal(quietAt({ from: 9, to: 17 }, at("2026-10-24T12:00:00Z"), "UTC"), true, "within a day, a Saturday too");
  assert.equal(quietAt({ from: 0, to: 0, weekends: true }, at("2026-10-22T12:00:00Z"), "UTC"), false, "weekends only: a Thursday rings");
  assert.equal(quietAt(null, at("2026-10-24T12:00:00Z"), "UTC"), false);
  assert.equal(quietLabel({ from: 17, to: 8, weekends: true }), "17:00–08:00 and weekends");
  assert.equal(quietLabel({ from: 0, to: 0, weekends: true }), "all weekend");
  assert.equal(quietLabel(null), "none");
});

test("a stored policy is read safely: missing or odd values fall back, numbers are kept in range", () => {
  assert.deepEqual(policyOf(undefined), DEFAULT_POLICY);
  const p = policyOf({ kinds: { mention: true, deploy: "yes" }, longTurnMin: 9999, bundleSec: -4, workHoursOnly: true });
  assert.equal(p.kinds.mention, true);
  assert.equal(p.kinds.deploy, true, "a non-boolean keeps the default");
  assert.equal(p.longTurnMin, 240);
  assert.equal(p.bundleSec, 0);
  assert.deepEqual(p.quiet, { from: 17, to: 8, weekends: true }, "the old weekdays 08–17 reads as quiet the rest of the time (#272)");
  assert.deepEqual(policyOf({ quiet: { from: 23, to: 23 } }).quiet, null, "from = to is no hours");
  assert.deepEqual(policyOf({ quiet: { from: 22, to: 6, weekends: "x" } }).quiet, { from: 22, to: 6 });
});

test("a toast's text is escaped into its XML", () => {
  const x = toastXml({ title: `<a & "b">`, body: "'c'", url: "/agents", tag: "t" }, "http://127.0.0.1:4848");
  assert.match(x, /&lt;a &amp; &quot;b&quot;&gt;/);
  assert.match(x, /launch="dovre:\/\/open\/agents"/, "through the launcher, so it opens the signed-in window");
  assert.match(toastXml({ title: "t", url: "/x?y=1#z", tag: "t" }), /launch="dovre:\/\/open\/"/, "only a plain path");
  assert.match(toastXml({ title: "t", url: "//evil.example", tag: "t" }), /launch="dovre:\/\/open\/"/);
  assert.ok(!x.includes("<a "));
});

test("the signature changes with what pages show, not with when it was gathered", () => {
  const a = snapshot();
  assert.equal(signature(a), signature({ ...a, at: a.at + 1000 }));
  assert.notEqual(signature(a), signature({ ...a, red: [{ repo: "ACME/x", branch: "main", workflow: "ci", since: "2026-10-22T06:00:00Z", failures: 1, url: "https://acme.ghe.com/x" }] as never }));
});

test("what's moving: people's work, releases and waiting deploys in one log, newest first; bots only when they release", () => {
  const now = at("2026-10-22T08:00:00Z");
  const s = snapshot({
    moves: { ok: true, value: [move({ at: "2026-10-22T07:30:00Z", verb: "merged", title: `Fix ${H}` }), move({ at: "2026-10-22T07:40:00Z", actor: "renovate[bot]", bot: true, verb: "opened" }), move({ at: "2026-10-22T07:41:00Z", actor: "release-please[bot]", bot: true, verb: "released", title: "v1.2.0" }), move({ at: "2026-10-20T07:00:00Z", verb: "opened" })] },
    deploys: { ok: true, value: [deploy({ createdAt: "2026-10-22T07:50:00Z" })] },
  });
  const f = feedOf(s, now);
  assert.deepEqual(f.map((e) => [e.who, e.what, e.tone]), [["per-hansen", "waits for prod approval", "warn"], ["release-please", "released", "ok"], ["per-hansen", "merged", "ok"]]);
  assert.equal(new Set(f.map((e) => e.key)).size, f.length, "keys are unique");
  const page = String(homePage({ operator: "me", nav: [] }, s, () => undefined, { now }));
  assertInert("today with the feed", page);
  assert.doesNotMatch(page, /class="t2 sm guest"/, "nobody's guest: nothing said");

  // A guest of the instance's snapshot (#544): whose work this is, and where to sign in. Hostile text stays text.
  const guest = String(homePage({ operator: "me", nav: [] }, snapshot({ login: H }), () => undefined, { now, guest: { connect: "/_auth/github" }, forge: { name: "GitHub", can: [] } }));
  assertInert("today for a guest", guest);
  assert.match(guest, /<p class="t2 sm guest">This is [^<]*'s work\. <a href="\/_auth\/github">Sign in with GitHub<\/a> to see your own\.<\/p>/);
  const nowhere = String(homePage({ operator: "me", nav: [] }, snapshot({ login: "op" }), () => undefined, { now, guest: {} }));
  assert.match(nowhere, /<p class="t2 sm guest">This is op's work\.<\/p>/);
  assert.match(String(homePage({ operator: "me", nav: [] }, snapshot({ login: "op" }), () => undefined, { now, guest: { connect: "javascript:alert(1)" } })), /<a href="#">Sign in with GitHub<\/a>/);
  assert.match(page, /<li class="fe" data-key="m:2026-10-22T07:30:00Z:per-hansen:/);
});

test("my PRs counted once each by what they wait on, drafts apart (a red draft is red too, as the briefing says)", () => {
  const n = prStats([pr({ checks: "FAILURE" }), pr({ checks: "FAILURE", draft: true }), pr({ review: "CHANGES_REQUESTED" }), pr({ openThreads: 2 }), pr({ review: "APPROVED" }), pr()]);
  assert.deepEqual({ ...n, ready: undefined }, { failing: 2, changes: 1, threads: 1, drafts: 1, ready: undefined });
});

test("Today can hide CI and shipping while still showing review work and linking to PR details", () => {
  const failed = pr({ number: 1, title: "Only CI failed", checks: "FAILURE",
    runs: [{ name: "Smoke CI", url: "https://github.com/acme/project/actions/runs/5", state: "bad" }] });
  const threads = pr({ number: 2, title: "Review discussion", checks: "ERROR", openThreads: 1 });
  const pending = pr({ number: 3, title: "Pending CI", checks: "PENDING" });
  const s = snapshot({
    prs: { ok: true, value: { mine: [failed, threads, pending], review: [] } },
    red: [{ repo: "acme/project", branch: "ci-noise", workflow: "CI", failures: 1, since: "", url: failed.url }],
    deploys: { ok: true, value: [deploy()] },
  });
  const page = String(homePage({ operator: "me", nav: [] }, s, () => undefined,
    { showCi: false, cards: { ship: { col: "off", order: 20 } } }));
  assert.doesNotMatch(page, /ci-noise|red builds?|Build failing|Checks running|failing<|Smoke CI|Ready to ship|waits for your approval/);
  assert.match(page, /Review discussion[\s\S]*1 open thread[\s\S]*Only CI failed/);
  assert.match(page, new RegExp(`href="/prs/${failed.repo}/1"`));
  assert.match(String(prBody(failed, { summary: () => undefined })), /Checks[\s\S]*1 failing[\s\S]*Smoke CI/);
});

test("Today puts visible priority cards before the counters and chart, in the configured order", () => {
  const packs = { cards: [
    { id: "signals-open", render: html`<section id="signals">Signals</section>` },
    { id: "hurven-focus", render: html`<section id="hurven">Hurven</section>` },
  ], failed: [] };
  const frame = { operator: "me", nav: [] };
  const s = snapshot();
  const standard = String(homePage(frame, s, () => undefined, { packs }));
  assert.match(standard, /class="glance"[\s\S]*class="horizon"[\s\S]*id="prs"/);

  const leadCards = ["hurven-focus", "prs", "signals-open"];
  const priority = String(homePage(frame, s, () => undefined, { packs, leadCards }));
  assert.match(priority, /class="today-priority"[\s\S]*id="hurven"[\s\S]*id="prs"[\s\S]*id="signals"[\s\S]*class="glance"[\s\S]*class="horizon"[\s\S]*class="today-main"/);
  for (const id of ["hurven", "prs", "signals"]) assert.equal(priority.split(`id="${id}"`).length, 2);

  const hidden = String(homePage(frame, s, () => undefined, { packs, leadCards, cards: { "hurven-focus": { col: "off", order: 0 } } }));
  assert.doesNotMatch(hidden, /id="hurven"/);
  assert.match(hidden, /id="prs"[\s\S]*id="signals"[\s\S]*class="glance"/);
});

test("the attention-only PR card includes review work and leaves out routine or CI-only PRs when CI is hidden", () => {
  const s = snapshot({ prs: { ok: true, value: {
    mine: [
      pr({ number: 1, title: "Routine PR" }),
      pr({ number: 2, title: "CI-only failure", checks: "FAILURE" }),
      pr({ number: 3, title: "Resolve this thread", checks: "FAILURE", openThreads: 1 }),
      pr({ number: 4, title: "Make these changes", review: "CHANGES_REQUESTED" }),
    ],
    review: [pr({ number: 5, title: "Review requested" })],
  } } });
  const page = String(homePage({ operator: "me", nav: [] }, s, () => undefined, { showCi: false, attentionOnly: true }));
  assert.match(page, /PRs that need you[\s\S]*Review requested[\s\S]*Make these changes[\s\S]*Resolve this thread[\s\S]*href="\/prs">All pull requests/);
  assert.doesNotMatch(page, /Routine PR|CI-only failure|Build failing/);
});

test("Decide & Unblock collapses when clear, ranks urgent needs, respects toggles, and keeps hostile inputs inert", async () => {
  const { packApp } = await import("../src/packs/testing.ts");
  const NOW = Date.parse("2026-10-22T09:00:00Z");
  const frame = { operator: "me", nav: [] };
  const clear = String(homePage(frame, snapshot(), () => undefined, { needs: [
    { kind: "mention", key: "m1", rank: 4, at: NOW, title: "FYI mention", href: "https://github.com/acme/repo/issues/1", tone: "neutral" },
  ] }));
  assert.doesNotMatch(clear, /id="decide"/);

  const urgent = String(homePage(frame, snapshot(), () => undefined, {
    showCi: false,
    cards: { ship: { col: "off", order: 20 } },
    on: (h) => h !== "/prs",
    needs: [
      { kind: "deploy", key: "d1", rank: 0, at: NOW, title: "Prod deploy waiting", href: "/deploys", tone: "bad" },
      { kind: "ci", key: "c1", rank: 0, at: NOW, title: "Red CI branch", href: "https://ci.test/1", tone: "bad" },
      { kind: "review", key: "r1", rank: 2, at: NOW - 1000, title: "Review #12", line: "alice asks", href: "/prs#pr-a-12", url: "https://github.com/acme/a/pull/12", tone: "accent" },
      { kind: "pack", pack: "tasks", label: "Tasks", key: "t1", rank: 1, at: NOW, title: `ADR-2 ${H}`, href: "javascript:alert(1)", tone: "warn" },
    ],
  }));
  assert.match(urgent, /id="decide"/);
  assert.match(urgent, /Decide &amp; unblock/);
  assert.doesNotMatch(urgent, /Prod deploy waiting|Red CI branch/);
  assert.match(urgent, /ADR-2[\s\S]*Review #12/, "rank 1 comes before rank 2");
  assert.match(urgent, /href="https:\/\/github\.com\/acme\/a\/pull\/12"/, "falls back to external forge URL when /prs pack is off");
  assertInert("Decide strip hostile", urgent);

  // Collapsible horizon & feed start closed and remember fold hooks.
  assert.match(urgent, /<details class="horizon" id="horizon" data-fold="horizon">/);
  assert.match(urgent, /<details class="card feed" id="feed" data-fold="feed"/);

  // today.capture slot: local todoPack provides quick-capture on Today, hosted returns "".
  const { testContext } = await import("../src/packs/testing.ts");
  const { todoPack } = await import("../src/packs/core/todo/index.ts");
  const todo = todoPack({ links: () => ({ ghe: "github.com", org: "ACME" }) });
  const localApp = packApp([todo]);
  const localToday = await (await localApp.get("/")).text();
  assert.match(localToday, /class="today-capture"[\s\S]*Quick capture to My list/);
  assert.equal(todo.slots!(testContext({ hosted: true }))["today.capture"]!({}), "");

  const hostileCap = String(homePage(frame, snapshot(), () => undefined, { capture: html`<form>${H}</form>` }));
  assertInert("Today capture hostile", hostileCap);
});
