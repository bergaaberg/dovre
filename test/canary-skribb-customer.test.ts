/** The Skribb customer page: one full record read on open, and the writes that act on it. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { recentActions } from "../src/actions/deploys.ts";
import { createCanary } from "../src/canary/app.ts";
import { hostedAccessAuth } from "../src/canary/auth.ts";
import { createCanaryHost } from "../src/canary/host.ts";
import { openView, type View, viewFor } from "../src/canary/pack.ts";
import { resolver } from "../src/canary/resolve.ts";
import { adaptSkribbRpc, createSkribbActionHandler, createSkribbClient, parseSnapshot, skribbCanaryPack } from "../src/canary/skribb.ts";
import type { Card, Kunde } from "../src/canary/skribb/reports/kunde.ts";
import { openDb } from "../src/db.ts";
import { at, kunde, NOW, reports } from "./skribb-ops.ts";

const ORIGIN = "https://dovre.example.com";

/** A hosted canary whose Skribb answers lookups with `answer` and records every write. */
async function canary(answer: (q: string) => unknown = kunde) {
  const db = openDb({ path: ":memory:" });
  const writes: unknown[][] = [];
  const asked: string[] = [];
  const outcome: { value: Record<string, unknown> } = { value: { outcome: "ok" } };
  const write = (method: string) => async (...args: unknown[]) => { writes.push([method, ...args]); return outcome.value; };
  const ops = {
    helse: async () => reports().helse,
    kunde: async ({ q }: { q: string }) => { asked.push(q); return answer(q); },
    ...Object.fromEntries(["suspender", "gjenopprett", "gjenopprettKonto", "pakke", "opphevSperre"].map((m) => [m, write(m)])),
  };
  const client = createSkribbClient({ binding: adaptSkribbRpc(ops, { now: () => NOW, readMs: 50 }), now: () => NOW });
  const data = parseSnapshot({ generatedAt: at(0), reports: Object.fromEntries(Object.entries(reports()).map(([k, v]) => [k, { data: v }])) }, NOW);
  const host = await createCanaryHost({
    repos: ["owner/skribb"], owners: "owner", now: () => NOW,
    extraPacks: () => [skribbCanaryPack({ runtime: "hosted", envelope: { state: "ok", data, fetchedAt: NOW }, now: NOW, readCustomer: client.fetchCustomer })],
  });
  const app = createCanary((_, q) => q, hostedAccessAuth(async () => ({ email: "alice@example.com" })), host.current(), undefined, { db: db.DB, handle: createSkribbActionHandler(client) }, host);
  const view = async (command: string) => (await (await app.request(`${ORIGIN}/api/view?q=${encodeURIComponent(command)}`)).json()) as View;
  return {
    host, writes, asked, outcome, db, view,
    page: async (command: string) => (await app.request(`${ORIGIN}/?q=${encodeURIComponent(command)}`)).text(),
    /** Presses an action as its page shows it, with `over` changing what's posted. */
    press: async (command: string, id: string, over: Record<string, string> = {}) => {
      const a = (await view(command)).actions?.find((x) => x.id === id);
      const res = await app.request(`${ORIGIN}/act`, {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ command, actionId: id, op: a?.op ?? "", version: a?.version ?? "", ...over }),
      });
      const to = new URL(res.headers.get("location") ?? "/", ORIGIN).searchParams;
      return { ok: to.get("act") === "ok", message: to.get("msg") ?? "" };
    },
  };
}

const rows = (view: View, title: string) => {
  const t = view.blocks?.find((b) => b.kind === "table" && b.title === title);
  assert.ok(t?.kind === "table", `No table ${title}`);
  return t.rows.map((r) => t.columns.map((c) => r.cells[c.key]));
};
const facts = (view: View) => Object.fromEntries((view.blocks ?? []).flatMap((b) => (b.kind === "properties" ? b.fields.map((f) => [f.label, f.value]) : [])));
const actions = (view: View) => view.actions?.map((a) => a.label) ?? [];
/** The fixture with its card changed. */
const changed = (more: Partial<Card>) => (q: string): Kunde => {
  const k = kunde(q);
  assert.ok(k.card && "data" in k.card);
  return { ...k, card: { data: { ...k.card.data, ...more } } };
};

test("an account's page has the whole record, read by address when it's opened", async () => {
  const { view, page, asked } = await canary();
  const v = await view("packs skribb show acct-fjord");
  assert.deepEqual(asked, ["fjord@example.com"]);
  assert.equal(facts(v).Package, "Skribb Mer");
  assert.match(facts(v)["Reader account"]!, /last active/);
  assert.equal(facts(v).Why, "hard_bounce");
  assert.deepEqual(rows(v, "Publications"), [
    ["Fjord Kaffe (fjord)", "Skribb Mer, trial to 5 Jan", "ready", "6"],
    ["Fjordristeriet (fjordrist)", "Free", "Stopped at seed", "Unknown"],
  ]);
  assert.equal(facts(v).fjordrist, "HTTP 500: SEED_ERROR (3 attempts)");
  assert.deepEqual(rows(v, "Domains").map((r) => [r[0], r[2]]), [["fjordkaffe.no", "Card failing"], ["fjordrist.no", "Doesn't renew"]]);
  assert.deepEqual(rows(v, "Since signup").map((r) => [r[0], r[2]]), [["Signed up", ""], ["Made a publication", "+2 h"], ["Went live", "+24 h"], ["First post: Vi brenner på nytt", "+9 d"], ["something-new", "+28 d"]]);
  assert.equal(rows(v, "Orders")[0]![1], "249 NOK");
  assert.deepEqual(rows(v, "Domains moving in")[0]!.slice(1, 3), ["awaiting_code, 2 rejected codes", "invalid_auth_code"]);
  assert.equal(rows(v, "Subscribes to").length, 1);
  assert.equal(rows(v, "Wrote to Skribb")[0]![2], "Read");
  assert.equal(rows(v, "Done by operators")[0]![0], "retried the startup of fjord (By hand)");
  assert.deepEqual(actions(v), ["Pause account", "Put on Skribb Litt", "Remove package", "Unblock email"]);
  const html = await page("packs skribb show acct-fjord");
  assert.equal(html.match(/class="confirm"/g)?.length, 4);
  assert.doesNotMatch(html, /\sstyle="|Couldn&#39;t be read/);
});

test("a record that can't be read says so and leaves the snapshot and Pause", async () => {
  const cases: [(q: string) => unknown, RegExp][] = [
    [() => { throw new Error("Network connection lost."); }, /Network connection lost/],
    [() => { throw new TypeError('The RPC receiver does not implement the method "kunde".'); }, /look up customers yet/],
    [() => new Promise(() => {}), /No answer in/],
    [() => ({ at: at(0), query: "", card: { error: "D1_ERROR" }, plans: [] }), /D1_ERROR/],
    [() => ({ at: at(0), hello: 1 }), /something else/],
    [() => kunde("ola"), /somebody else/],
  ];
  for (const [answer, why] of cases) {
    const c = await canary(answer);
    const v = await c.view("packs skribb show acct-fjord");
    assert.match(facts(v)["Couldn't be read"]!, why);
    assert.equal(facts(v).Email, "fjord@example.com");
    assert.equal(rows(v, "Publications").length, 1);
    assert.deepEqual(actions(v), ["Pause account"]);
    const gone = await c.press("packs skribb show acct-fjord", "plan-litt", { op: "skribb.plan.set", version: "x" });
    assert.equal(gone.ok, false);
    assert.match(gone.message, /Nothing changed/);
    assert.equal(c.writes.length, 0);
  }
  // One odd part is said in its place, and the rest stay.
  const odd = await (await canary(changed({ orders: [null] as never }))).view("packs skribb show acct-fjord");
  assert.equal(rows(odd, "Domains").length, 2);
  assert.ok(odd.blocks?.some((b) => b.kind === "properties" && b.title === "Orders"));
});

test("anyone at Skribb can be looked up, and an account leads to its own page", async () => {
  const { view, host } = await canary();
  assert.equal((await view("packs skribb customer fjord")).command, "packs skribb show acct-fjord");
  const reader = await view("packs skribb customer leser@example.com");
  assert.equal(reader.title, "Lise Leser");
  assert.equal(facts(reader).Status, "Reader account deleted");
  assert.deepEqual(actions(reader), ["Restore reader account"]);
  const nobody = await view("packs skribb customer hvem");
  assert.equal(facts(nobody)["Looked up"], "hvem");
  assert.deepEqual(actions(nobody), []);
  // Without its loader's answer (as for an agent) the lookup names nobody.
  assert.doesNotMatch(JSON.stringify(viewFor(host.current(), "packs skribb customer leser@example.com")?.blocks), /Lise/);

  if (!existsSync("dist/canary/resolve.wasm")) return;
  const engine = resolver(new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm")));
  const resolve = (q: string) => engine.resolve(host.current().operations, q);
  const found = resolve("dovre packs skribb customer kari.h+a@example.com");
  assert.ok(found.ok && found.command === "packs skribb customer kari.h+a@example.com");
  for (const bad of ["<script>", "-x", "a b", "a/b", ""]) assert.equal(resolve(`packs skribb customer ${bad}`).ok, false, bad);
});

test("each write reaches Skribb as the operator, for the customer as just read", async () => {
  const c = await canary();
  const fjord = "packs skribb show acct-fjord";
  const by = "alice@example.com";
  c.outcome.value = { outcome: "ok", reached: 1, of: 2, failed: ["fjordrist", "<script>"] };
  assert.match((await c.press(fjord, "pause-fjord")).message, /Account paused\. It reached 1 of 2/);
  assert.match((await c.press(fjord, "plan-litt", { field_plan: "gratis", id: "ola" })).message, /Package changed\. It didn't reach fjordrist, so/);
  assert.match((await c.press(fjord, "plan-none")).message, /Package removed/);
  assert.equal((await c.press(fjord, "unblock-email")).ok, true);
  assert.equal((await c.press("packs skribb show acct-borte", "restore-writer")).ok, true);
  assert.equal((await c.press("packs skribb customer leser@example.com", "restore-reader")).ok, true);
  assert.deepEqual(c.writes, [
    ["suspender", by, { writerId: "fjord" }],
    ["pakke", by, { writerId: "fjord", plan: "litt" }],
    ["pakke", by, { writerId: "fjord", plan: "" }],
    ["opphevSperre", by, { adresse: "fjord@example.com" }],
    ["gjenopprettKonto", by, { type: "writer", id: "borte" }],
    ["gjenopprettKonto", by, { type: "reader", id: "leser" }],
  ]);
  const log = await recentActions(c.db.DB, 10);
  assert.equal(log[0]!.kind, "skribb.account.restore");
  assert.ok(log.every((l) => !l.target.includes("@")), "a looked-up address is kept out of the log");

  c.outcome.value = { outcome: "refused" };
  assert.match((await c.press(fjord, "plan-litt")).message, /Stripe manages/);
  c.outcome.value = { outcome: "denied" };
  assert.match((await c.press(fjord, "unblock-email")).message, /operator list/);
});

test("a customer who changed since the page was drawn isn't written to", async () => {
  let now = kunde;
  const c = await canary((q) => now(q));
  const fjord = "packs skribb show acct-fjord";
  const version = (await c.view(fjord)).actions!.find((a) => a.id === "plan-litt")!.version;
  now = changed({ plans: [] });
  const stale = await c.press(fjord, "plan-litt", { version });
  assert.match(stale.message, /changed since/);
  now = changed({ suppression: null });
  assert.match((await c.press(fjord, "unblock-email", { op: "skribb.email.unblock" })).message, /no longer available/);
  assert.equal(c.writes.length, 0);
});

test("hostile text in a record stays text", async () => {
  const evil = `<script>alert(1)</script>"><img src=x onerror=alert(1)> javascript:alert(1)`;
  const poison = (v: unknown, key = ""): unknown =>
    Array.isArray(v) ? v.map((x) => poison(x, key))
      : typeof v === "object" && v !== null ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, poison(x, k)]))
        : typeof v === "string" && !/At$|^(id|at|purgeAfter)$/.test(key) ? `${v} ${evil}` : v;
  const c = await canary((q) => poison(kunde(q)));
  for (const command of ["packs skribb show acct-fjord", "packs skribb show acct-borte", "packs skribb customer leser@example.com", "packs skribb customer hvem"]) {
    const html = await c.page(command);
    assert.doesNotMatch(html, /<script>alert|<img|href="javascript|shape this page/i, command);
    assert.match(html, /alert\(1\)/, command);
  }
});

test("a pack's reader that throws or answers nonsense leaves the view as it was, and says so", async () => {
  const { host } = await canary();
  const views = host.current();
  const base = viewFor(views, "packs skribb show acct-ola");
  for (const load of [async () => { throw new Error("boom"); }, async (_: string, view: View) => ({ view: { ...view, blocks: [{ kind: "nope" }] as never } })]) {
    const opened = await openView(Object.assign(new Map(views), { packLoaders: new Map([["skribb", load]]) }), "packs skribb show acct-ola");
    assert.deepEqual(opened.view?.blocks?.slice(1), base?.blocks);
    assert.match(JSON.stringify(opened.view?.blocks?.[0]), /couldn't be read/);
    assert.ok(opened.problem);
  }
});
