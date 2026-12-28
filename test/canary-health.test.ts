import assert from "node:assert/strict";
import { test } from "node:test";
import { health, type WatchedApp } from "../src/canary/health.ts";
import { groupsOf, isSurge, usualOf } from "../src/canary/health/gather.ts";
import { viewFor, workspace, type Pack } from "../src/canary/pack.ts";
import { projectHomeViews } from "../src/canary/projections.ts";
import { addDays, localDayStart, localHour } from "../src/canary/projections/calendar.ts";
import { openDb } from "../src/db.ts";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 28, 14, 30);
const APPS: WatchedApp[] = [
  { id: "shop", name: "Shop", site: "https://shop.example.com", workers: ["shop-api", "shop-*"], databases: ["shop", "shop-t-*"], asks: "SHOP" },
  { id: "blog", name: "Blog", workers: ["blog"], hosts: { blog: ["blog.example.com"] } },
];

type Counts = Record<string, [requests: number, errors: number]>;

/** Cloudflare's API as Health asks it. `fail` answers one of its parts with a status. */
function cloudflare(workers: Counts, hosts: Counts = {}) {
  const cf = { workers, hosts, fail: {} as Partial<Record<"workers" | "hosts" | "deploys" | "databases", number>>, asked: [] as string[], windows: [] as string[], trigger: "deployment" };
  const no = (status: number) => Response.json({ success: false, errors: [{ message: `no <b>luck</b> ${status}` }] }, { status });
  const fetchFn: typeof fetch = async (input, init) => {
    const url = String(input);
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer tok");
    if (url.endsWith("/graphql")) {
      const { query, variables } = JSON.parse(String(init!.body)) as { query: string; variables: { since: string; until: string } };
      const datetimeHour = new Date(Math.floor((Date.parse(variables.until) - 1) / HOUR) * HOUR).toISOString();
      if (query.includes("workersInvocationsAdaptive")) {
        cf.asked.push("workers");
        cf.windows.push(`${variables.since} ${variables.until}`);
        if (cf.fail.workers) return no(cf.fail.workers);
        const rows = Object.entries(cf.workers).map(([scriptName, [requests, errors]]) => ({ sum: { requests, errors }, dimensions: { scriptName, datetimeHour } }));
        return Response.json({ data: { viewer: { accounts: [{ workersInvocationsAdaptive: rows }] } }, errors: null });
      }
      cf.asked.push("hosts");
      if (cf.fail.hosts) return no(cf.fail.hosts);
      const rows = (i: 0 | 1) => Object.entries(cf.hosts).map(([clientRequestHTTPHost, n]) => ({ count: n[i], dimensions: { clientRequestHTTPHost, datetimeHour } }));
      return Response.json({ data: { viewer: { accounts: [{ all: rows(0), failed: rows(1) }] } } });
    }
    if (url.includes("/deployments")) {
      if (cf.fail.deploys) return no(cf.fail.deploys);
      return Response.json({ success: true, result: { deployments: [{ created_on: new Date(NOW - 2 * HOUR).toISOString(), annotations: { "workers/triggered_by": cf.trigger } }, { created_on: new Date(NOW - 90 * HOUR).toISOString() }] } });
    }
    if (cf.fail.databases) return no(cf.fail.databases);
    return Response.json({ success: true, result: [{ name: "shop", file_size: 3 << 20 }, { name: "shop-t-1", file_size: 1024 }, { name: "other", file_size: 9 }] });
  };
  return { cf, fetchFn };
}

function setup(cfg: ReturnType<typeof cloudflare>, env: Record<string, unknown> = {}, apps = APPS) {
  const clock = { now: NOW };
  const db = openDb({ path: ":memory:" });
  const all = { DB: db.DB, CF_ACCOUNT_ID: "acc", CF_API_TOKEN: "tok", TZ_NAME: "Europe/Oslo", ...env };
  const copy = () => health({ apps, fetchFn: cfg.fetchFn })({ env: all, now: () => clock.now });
  return { clock, db, copy };
}

/** The pack in a workspace, which is where its blocks and links are checked. */
const show = (pack: Pack) => workspace("t", [pack], () => {
  const home = projectHomeViews([pack.contributions!], { now: NOW, timeZone: "UTC" });
  return [home.now, home.today, home.needs];
});
const text = (pack: Pack, command = "packs health") => JSON.stringify(viewFor(show(pack), command));

test("local days start at local midnight, also when the clocks change", () => {
  assert.equal(localDayStart("2026-12-28", "Europe/Oslo"), Date.UTC(2026, 11, 27, 23));
  assert.equal(localDayStart("2026-07-01", "Europe/Oslo"), Date.UTC(2026, 5, 30, 22));
  assert.equal(localDayStart("2026-03-30", "Europe/Oslo") - localDayStart("2026-03-29", "Europe/Oslo"), 23 * HOUR);
  assert.equal(localDayStart("2026-10-26", "Europe/Oslo") - localDayStart("2026-10-25", "Europe/Oslo"), 25 * HOUR);
  assert.equal(localDayStart("2026-12-28", "Pacific/Kiritimati"), Date.UTC(2026, 11, 27, 10));
  assert.equal(localHour(Date.UTC(2026, 11, 27, 23), "Europe/Oslo"), 0);
  assert.equal(addDays("2027-01-01", -1), "2026-12-31");
});

test("a pattern takes what isn't named, once", () => {
  assert.deepEqual(groupsOf(["a-web", "a-t-*", "a-*"], ["a-web", "a-t-1", "a-x", "b"]).map((g) => g.members), [["a-web"], ["a-t-1"], ["a-x"]]);
});

test("a usual day needs three days, and a jump needs five times that and real traffic", () => {
  assert.equal(usualOf([1, 2]), undefined);
  assert.equal(usualOf([900, 10, 20]), 20);
  assert.equal(isSurge(100_000, 13_000), true);
  assert.equal(isSurge(19_000, 100), false);
  assert.equal(isSurge(1_000_000, undefined), false);
});

test("each app's numbers, deploys and databases, with the worst first", async () => {
  const c = cloudflare({ "shop-api": [1000, 20], "shop-jobs": [500, 0], other: [9, 9] }, { "blog.example.com": [300, 0] });
  const { copy } = setup(c, { SHOP: { health: async () => [{ title: "Orders", facts: [{ label: "Today", value: 12 }], items: [{ title: "<script>alert(1)</script>Late", detail: "javascript:alert(1)" }] }] } });
  const h = copy();
  await h.refresh!();
  const pack = h.pack();
  assert.deepEqual(pack.entries.map((e) => [e.id, e.note]), [["shop", "20 errors in 1,500 requests"], ["blog", "300 requests, 0 errors"]]);
  assert.match(pack.summary!, /1 of 2 apps needs a look/);
  const page = text(pack);
  assert.match(page, /"status":"Failing"/);
  const shop = text(pack, "packs health show shop");
  for (const has of ["shop-* (1)", "3.0 MB", "shop-t-* (1)", "Deployed", "Orders", "https://shop.example.com"]) assert.ok(shop.includes(has), has);
  assert.doesNotMatch(shop, /<script|javascript:|other/);
  assert.deepEqual(pack.contributions!.attention!.map((a) => [a.dedupeKey, a.kind, a.command]), [["health:shop", "failed_checks", "packs health show shop"]]);
  assert.deepEqual(pack.contributions!.activity!.map((a) => a.title), ["shop-api: deployed", "blog: deployed"]);
});

test("copies of the Worker share one reading for five minutes, and a new one shows it at once", async () => {
  const c = cloudflare({ "shop-api": [1000, 0] });
  const { clock, copy } = setup(c);
  const reads = () => c.cf.asked.filter((x) => x === "workers").length;
  const one = copy();
  await one.refresh!();
  const first = reads();
  clock.now += 6 * 60_000;
  const two = copy();
  await two.refresh!();
  assert.equal(reads(), first, "the first page shows what's kept rather than wait");
  assert.match(two.pack().summary!, /2 apps/);
  await Promise.all([one.refresh!(), two.refresh!()]);
  assert.equal(reads(), first + 1);
  await one.refresh!();
  assert.equal(reads(), first + 1);
});

test("a failed read keeps the last numbers and says so; a rate limit holds every copy off", async () => {
  const c = cloudflare({ "shop-api": [1000, 50] });
  const { clock, copy } = setup(c);
  const h = copy();
  await h.refresh!();
  c.cf.fail.workers = 500;
  clock.now += 6 * 60_000;
  await h.refresh!();
  let pack = h.pack();
  assert.match(text(pack), /Requests and errors couldn't be read.*no luck 500.*These numbers are from/);
  assert.equal(pack.contributions!.stale, true);
  assert.equal(pack.contributions!.attention!.length, 1);
  c.cf.fail.workers = 429;
  clock.now += 6 * 60_000;
  await h.refresh!();
  const asked = c.cf.asked.length;
  clock.now += 10 * 60_000;
  await copy().refresh!();
  await h.refresh!();
  assert.equal(c.cf.asked.length, asked);
  assert.match(text(h.pack()), /slow down/);
  c.cf.fail = {};
  clock.now += 6 * 60_000;
  await h.refresh!();
  pack = h.pack();
  assert.equal(pack.contributions!.stale, undefined);
  assert.doesNotMatch(text(pack), /Latest read/);
});

test("what can't be read is never a zero", async () => {
  const c = cloudflare({ "shop-api": [10, 0] });
  Object.assign(c.cf.fail, { hosts: 403, deploys: 403, databases: 403 });
  const { copy } = setup(c, { SHOP: { health: async () => { throw new Error("asleep"); } } });
  const h = copy();
  await h.refresh!();
  const pack = h.pack();
  assert.equal(pack.entries.find((e) => e.id === "blog")!.note, "No numbers");
  assert.match(text(pack), /Database sizes couldn't be read.*static sites couldn't be read/);
  assert.match(text(pack, "packs health show shop"), /Couldn't be read.*Didn't answer.*asleep/);
  c.cf.fail = { workers: 500 };
  const none = setup(c).copy();
  await none.refresh!();
  assert.match(text(none.pack()), /hasn't given any numbers yet/);
});

test("yesterday is kept once, midnight to midnight, and a jump over the usual day needs a look", async () => {
  const c = cloudflare({ "shop-api": [1000, 2] }, { "blog.example.com": [40, 0] });
  const { clock, db, copy } = setup(c);
  clock.now = Date.UTC(2026, 11, 24, 23, 30);
  const h = copy();
  await h.refresh!();
  assert.equal((await db.DB.prepare("SELECT * FROM health_days").all()).results.length, 0, "half past midnight in Oslo is too soon");
  for (let i = 0; i < 4; i++) {
    clock.now = Date.UTC(2026, 11, 25 + i, 4);
    await h.refresh!();
    clock.now += 6 * 60_000;
    await h.refresh!();
  }
  assert.ok(c.cf.windows.includes("2026-12-26T23:00:00.000Z 2026-12-27T23:00:00.000Z"));
  assert.deepEqual((await db.DB.prepare("SELECT day, requests, errors FROM health_days WHERE app = 'shop' ORDER BY day").all()).results.map((r) => ({ ...(r as object) })),
    ["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"].map((day) => ({ day, requests: 1000, errors: 2 })));
  c.cf.workers = { "shop-api": [60_000, 0] };
  clock.now += 6 * 60_000;
  await h.refresh!();
  const pack = h.pack();
  assert.match(text(pack), /2 on 27 Dec/);
  assert.match(text(pack, "packs health show shop"), /about 60 times a usual day.*Day by day/);
  assert.deepEqual(pack.contributions!.attention!.map((a) => a.dedupeKey), ["health:surge:shop"]);
});

test("it says what's missing before it's set up", async () => {
  const h = setup(cloudflare({}), { CF_API_TOKEN: "", DB: undefined }).copy();
  await h.refresh!();
  assert.match(text(h.pack()), /Health needs the DB database and CF_API_TOKEN/);
});

test("a rollback is told from a deploy, and odd ids still make a page", async () => {
  const c = cloudflare({ x: [1, 0] });
  c.cf.trigger = "rollback";
  const h = setup(c, {}, [{ id: "My App!", name: "<b>x</b>", workers: ["x"] }, { id: "my app", name: "Twice", workers: [] }]).copy();
  await h.refresh!();
  assert.match(text(h.pack(), "packs health show my-app"), /Rolled back/);
  assert.equal(h.pack().entries.length, 1);
});
