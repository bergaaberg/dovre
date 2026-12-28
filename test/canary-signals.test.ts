import assert from "node:assert/strict";
import { test } from "node:test";
import { openView, workspace } from "../src/canary/pack.ts";
import { type AttentionItem, type PackContribution, projectHomeViews } from "../src/canary/projections.ts";
import { digestOf, morningDigest } from "../src/canary/signals/digest.ts";
import { evaluate } from "../src/canary/signals/evaluate.ts";
import { createSignalsActionHandler, signalsPack } from "../src/canary/signals/project.ts";
import { raiseReport, resolveReport } from "../src/canary/signals/report.ts";
import { createSignalsStore } from "../src/canary/signals/store.ts";
import { openDb } from "../src/db.ts";
import type { DeliveryReport, PushPayload } from "../src/push.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOON = Date.UTC(2026, 11, 28, 12);

const flagged = (id: string, over: Partial<AttentionItem> = {}): AttentionItem => ({ id, dedupeKey: `shop:${id}`, kind: "pending_decision", title: `Shop ${id}`, timestamp: 0, command: "packs shop", ...over });
const shop = (attention: AttentionItem[], over: Partial<PackContribution> = {}): PackContribution => ({ packId: "shop", packName: "Shop", attention, ...over });

function setup(at = NOON) {
  const clock = { now: at };
  const db = openDb({ path: ":memory:" }).DB;
  const store = createSignalsStore(db, () => clock.now);
  const pushed: PushPayload[] = [];
  const answer: DeliveryReport = { sent: 1, failed: 0, dropped: 0, total: 1 };
  const send = async (p: PushPayload) => (pushed.push(p), answer);
  const run = (...contributions: PackContribution[]) => evaluate(store, contributions, { send, now: clock.now, timeZone: "UTC" });
  const titles = async () => (await store.open()).map((s) => s.title);
  return { clock, db, store, pushed, answer, send, run, titles };
}

test("a signal rings once, stands while it lasts and clears with it", async () => {
  const { clock, store, pushed, run } = setup();
  await run(shop([flagged("stock")]));
  for (let i = 0; i < 3; i++) {
    clock.now += 5 * MIN;
    await run(shop([flagged("stock")]));
  }
  assert.deepEqual(pushed.map((p) => p.title), ["Shop stock"]);
  const [s] = await store.open();
  assert.equal(pushed[0]!.href, `/?q=packs%20signals%20show%20${s!.id}`);
  assert.deepEqual([s!.count, s!.firstSeen, s!.lastSeen], [1, NOON, clock.now]);
  assert.equal((await run(shop([]))).resolved, 1);
  assert.deepEqual(await store.open(), []);

  clock.now += HOUR;
  await run(shop([flagged("stock")]));
  assert.equal((await store.open())[0]!.id, s!.id, "back within a day is the same signal");
  assert.equal(pushed.length, 1);
  clock.now += 24 * HOUR;
  await run(shop([flagged("stock")]));
  assert.equal(pushed.length, 2, "one that still stands is said again a day later");
});

test("worse rings again; back to amber and red again doesn't", async () => {
  const { clock, pushed, run } = setup();
  for (const kind of ["pending_decision", "failed_checks", "pending_decision", "failed_checks"] as const) {
    await run(shop([flagged("stock", { kind })]));
    clock.now += 5 * MIN;
  }
  assert.deepEqual(pushed.map((p) => p.tone), ["warn", "bad"]);
});

test("a pack that couldn't be read keeps its signals; one that's gone doesn't", async () => {
  const { titles, run } = setup();
  await run(shop([flagged("stock")]), { packId: "gone", attention: [flagged("x", { dedupeKey: "gone:x" })] });
  await run(shop([], { stale: true }));
  assert.deepEqual(await titles(), ["Shop stock"]);
});

test("one person's own attention, and work that only waits, stay out", async () => {
  const { titles, run } = setup();
  await run(shop([flagged("mine", { viewer: "a@example.com" }), flagged("review", { kind: "review_requested" })]), shop([flagged("hers")], { viewer: "b@example.com" }));
  assert.deepEqual(await titles(), []);
});

test("amber waits out the night for the digest, and red doesn't", async () => {
  const { clock, store, pushed, send, run } = setup(Date.UTC(2026, 11, 28, 23));
  const all = shop([flagged("stock"), flagged("down", { kind: "failed_checks" })]);
  await run(all);
  assert.deepEqual(pushed.map((p) => p.title), ["Shop down"]);
  const digest = async () => morningDigest(store, async () => ({ signals: await store.open(), contributions: [all], openTasks: 1 }), send, clock.now, "UTC");
  assert.equal(await digest(), false);
  clock.now = Date.UTC(2026, 11, 29, 7, 2);
  await run(all);
  assert.deepEqual([await digest(), await digest()], [true, false]);
  assert.deepEqual(pushed.slice(1).map((p) => [p.title, p.body]), [["Good morning: 2 signals open", "Shop down. Shop stock. 1 open task."]]);
  assert.equal((await store.digests())[0]!.day, "2026-12-29");
});

test("a digest says what it couldn't read, and never calls that all clear", () => {
  const input = { signals: [], contributions: [shop([], { stale: true })], now: NOON };
  assert.deepEqual(digestOf(input), { title: "Good morning: not everything could be read", body: "Couldn't read Shop.", tone: "warn" });
  assert.deepEqual(digestOf({ signals: [], contributions: [], now: NOON }), { title: "Good morning: all clear", body: "Nothing needs you.", tone: "ok" });
});

test("a push that failed everywhere is tried again", async () => {
  const { clock, pushed, answer, run } = setup();
  Object.assign(answer, { sent: 0, failed: 1 });
  await run(shop([flagged("stock")]));
  Object.assign(answer, { sent: 1, failed: 0 });
  for (let i = 0; i < 2; i++) {
    clock.now += 5 * MIN;
    await run(shop([flagged("stock")]));
  }
  assert.equal(pushed.length, 2);
});

/** Signals beside the pack its signals are about, as an instance has them. */
async function page(t: ReturnType<typeof setup>, opens = true) {
  const input = { open: await t.store.open(), resolved: await t.store.resolved(), digests: await t.store.digests(), now: t.clock.now, timeZone: "UTC", opens: () => opens };
  const pack = signalsPack(input);
  const views = workspace("t", [pack, { id: "shop", name: "Shop", icon: "box", about: "Shop", entries: [] }], () => {
    const home = projectHomeViews([pack.contributions!], { now: t.clock.now, timeZone: "UTC" });
    return [home.now, home.today, home.needs];
  });
  return { pack, view: async (command: string) => (await openView(views, command)).view! };
}

test("muting quiets a signal for a day; only a report can be resolved by hand", async () => {
  const t = setup();
  await t.run(shop([flagged("stock")]));
  const { id } = await raiseReport({ DB: t.db }, { source: "tail", app: "shop", title: "Log errors", dedupeKey: "shop:stock" }, { now: () => t.clock.now });
  const stock = (await t.store.open()).find((s) => s.origin === "pack")!;
  const handle = createSignalsActionHandler(t.store, () => t.clock.now);
  const act = async (show: number, op: string) => {
    const view = await (await page(t)).view(`packs signals show ${show}`);
    const d = view.actions?.find((a) => a.op === op);
    return d ? handle({ command: view.command, actionId: d.id, op, version: d.version, fields: {} }, d, view) : undefined;
  };
  assert.equal(await act(stock.id, "signals.resolve"), undefined);
  assert.deepEqual(await act(stock.id, "signals.mute"), { ok: true, message: "Muted for a day." });
  assert.match(JSON.stringify(await (await page(t)).view("packs signals tab muted")), /Shop stock/);
  assert.doesNotMatch(JSON.stringify((await (await page(t)).view("packs signals")).blocks![1]), /Shop stock/);
  t.clock.now += 23 * HOUR;
  await t.run(shop([flagged("stock", { kind: "failed_checks" })]));
  assert.equal(t.pushed.length, 1);
  t.clock.now += 2 * HOUR;
  await t.run(shop([flagged("stock", { kind: "failed_checks" })]));
  assert.equal(t.pushed.length, 2);

  const attention = async () => (await page(t)).pack.contributions!.attention!.map((a) => a.title);
  assert.deepEqual(await attention(), ["Log errors"], "a pack's own signal is already in Now");
  assert.deepEqual(await act(id, "signals.resolve"), { ok: true, message: "Resolved." });
  assert.deepEqual(await attention(), []);
  const { ok } = await handle({ command: "", actionId: "", op: "signals.resolve", version: "open", fields: {} }, { id: "x", op: "signals.resolve", label: "", question: "", writeKind: "x", version: "open", target: { id: String(id) } }, await (await page(t)).view("packs signals"));
  assert.equal(ok, false);
});

test("a signal links to what it's about while that's there", async () => {
  const t = setup();
  await t.run(shop([flagged("stock")]));
  const show = `packs signals show ${(await t.store.open())[0]!.id}`;
  assert.match(JSON.stringify((await (await page(t)).view(show)).blocks), /"command":"packs shop"/);
  assert.doesNotMatch(JSON.stringify((await (await page(t, false)).view(show)).blocks), /"command"/);
});

test("a report counts each time, clears by its key, and can't carry markup or an unsafe link", async () => {
  const { clock, db, store } = setup();
  const env = { DB: db };
  const report = { source: "tail", title: "<script>alert(1)</script>Errors", tone: "bad", dedupeKey: "k", href: "javascript:alert(1)" };
  await raiseReport(env, report, { now: () => clock.now });
  await raiseReport(env, { ...report, href: "https://shop.example.com/logs" }, { now: () => clock.now });
  const [s] = await store.open();
  assert.deepEqual([s!.title, s!.count, s!.tone, s!.link], ["alert(1)Errors", 2, "bad", "https://shop.example.com/logs"]);
  const t = setup();
  await raiseReport({ DB: t.db }, report, { now: () => NOON });
  assert.equal((await t.store.open())[0]!.link, "");
  assert.deepEqual([await resolveReport(env, "k"), await resolveReport(env, "k")], [true, false]);
  await assert.rejects(raiseReport(env, { ...report, dedupeKey: " " }), /dedupeKey is required/);
  await assert.rejects(raiseReport({}, report), /no DB binding/);
});
