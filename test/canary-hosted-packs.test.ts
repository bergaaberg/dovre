/** Packs written to `contract.ts`, in the hosted Worker. Only the Rust-built resolver is stood in for. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { recentActions } from "../src/actions/deploys.ts";
import { type AnyPack, definePack, source } from "../src/canary/contract.ts";
import { startPacks } from "../src/canary/contract-testing.ts";
import { createHostedWorker, type HostedBindings } from "../src/canary/hosted-worker.ts";
import type { InstancePackFactory } from "../src/canary/instance.ts";
import { createPackRuntime } from "../src/canary/pack-runtime.ts";
import { openDb } from "../src/db.ts";

const NOW = Date.parse("2026-12-28T12:00:00Z");
const ORIGIN = "https://dovre.example.com";
const b64url = (data: string | Uint8Array) => Buffer.from(data).toString("base64url");

/** Takes every command as it's typed. The real resolver has tests of its own. */
function standInResolver(t: TestContext): WebAssembly.Module {
  t.mock.method(WebAssembly, "Instance", function () {
    const memory = { buffer: new ArrayBuffer(1 << 20) };
    return {
      exports: {
        memory, buffer: () => 0, capacity: () => 1 << 20,
        exec: (len: number) => {
          const [verb, input] = new TextDecoder().decode(new Uint8Array(memory.buffer, 0, len)).split("\n");
          return new TextEncoder().encodeInto(verb === "RESOLVE" ? `OK\t0\t${input}` : "", new Uint8Array(memory.buffer)).written;
        },
      },
    };
  } as never);
  return new WebAssembly.Module(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
}

async function startWorker(t: TestContext, packs: readonly (InstancePackFactory | AnyPack)[], more: Record<string, unknown> = {}) {
  const wasm = standInResolver(t);
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"],
  );
  const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k", alg: "RS256", use: "sig" };
  const as = async (email: string) => {
    const claims = { iss: "https://team.cloudflareaccess.com", aud: "aud", exp: Math.floor(Date.now() / 1000) + 300, email };
    const input = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "k" }))}.${b64url(JSON.stringify(claims))}`;
    const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(input)));
    return { "cf-access-jwt-assertion": `${input}.${b64url(sig)}` };
  };
  const db = openDb({ path: ":memory:" }).DB;
  const env = {
    DB: db, CF_ACCESS_TEAM: "team", CF_ACCESS_AUD: "aud", ALLOWED_EMAILS: "a@x.no,b@x.no", CANARY_REPOS: "o/app", REPO_OWNERS: "o", ...more,
  } as HostedBindings;
  const worker = createHostedWorker({ wasm, packs, now: () => NOW, authOverrides: { fetchFn: async () => Response.json({ keys: [jwk] }) } });
  return {
    db,
    tick: () => worker.scheduled({}, env),
    page: async (who: string, command: string) => {
      const res = await worker.fetch(new Request(`${ORIGIN}/api/view?q=${encodeURIComponent(command)}`, { headers: await as(who) }), env);
      return { status: res.status, text: await res.text() };
    },
    act: async (who: string, form: Record<string, string>) => {
      const res = await worker.fetch(new Request(`${ORIGIN}/act`, {
        method: "POST",
        headers: { ...(await as(who)), origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(form),
      }), env);
      return new URL(res.headers.get("location") ?? "/", ORIGIN).searchParams;
    },
  };
}

type Item = { id: number; title: string; owner: string };

/** Alarms in a table of its own: the shared ones have no owner. */
const alarms = (o: { unread?: () => boolean; broken?: () => boolean } = {}) =>
  definePack({
    id: "alarms", name: "Alarms", icon: "alert", about: "What went off.",
    settings: [{ key: "ALARMS_PLACE", label: "Place", defaultValue: "Home" }],
    migrations: [{ id: "1", sql: "CREATE TABLE alarms_items (id INTEGER PRIMARY KEY, title TEXT NOT NULL, owner TEXT NOT NULL)" }],
    sources: {
      items: source({
        load: async (ctx) => {
          if (o.unread?.()) throw new Error("the alarms are unreachable");
          return (await ctx.db.prepare("SELECT id, title, owner FROM alarms_items ORDER BY id").all<Item>()).results;
        },
      }),
      place: source({ load: async (ctx) => ctx.settings.ALARMS_PLACE }),
    },
    actions: {
      add: {
        about: "Add an alarm",
        run: async (ctx, { fields, viewer }) => {
          await ctx.db.prepare("INSERT INTO alarms_items (title, owner) VALUES (?, ?)").bind(fields.title, fields.mine === "true" ? (viewer ?? "") : "").run();
          return { ok: true, message: "Added." };
        },
      },
    },
    show: ({ sources, viewer, now, ui }) => {
      if (o.broken?.()) throw new Error("no luck");
      const mine = (sources.items.data ?? []).filter((i) => !i.owner || i.owner === viewer);
      return {
        summary: `${mine.length} at ${sources.place.data}`,
        entries: mine.map((i) => ui.record({ id: `A-${i.id}`, title: i.title, note: "Rang", group: "Rang" })),
        page: { blocks: [], actions: [ui.act("add", { label: "Add", question: "Add it?", fields: [ui.field.text("title", { label: "Title" }), { name: "mine", label: "Only mine", kind: "checkbox" }] })] },
        home: { attention: mine.map((i) => ({ id: `A-${i.id}`, kind: "failed_checks", title: ui.text(i.title), timestamp: now, command: ui.link(`A-${i.id}`) })) },
      };
    },
  });

const add = (title: string, more: Record<string, string> = {}) => ({ command: "packs alarms", actionId: "add", op: "alarms.add", version: "1", field_title: title, ...more });

test("hosted, a contract pack reads, shows per viewer and writes as whoever is signed in", async (t) => {
  const w = await startWorker(t, [alarms()], { ALARMS_PLACE: "Cabin" });
  assert.match((await w.page("a@x.no", "packs alarms")).text, /0 at Cabin/);
  assert.equal((await w.act("a@x.no", add("Smoke", { field_mine: "on" }))).get("act"), "ok");
  assert.match((await w.page("a@x.no", "packs alarms show A-1")).text, /Smoke/);
  assert.ok(!(await w.page("b@x.no", "packs alarms")).text.includes("Smoke"));
  assert.ok(!(await w.page("b@x.no", "packs alarms show A-1")).text.includes("Smoke"));
  const [logged] = await recentActions(w.db, 1);
  assert.deepEqual([logged!.kind, logged!.actor], ["alarms.add", "a@x.no"]);
});

test("hosted, factories and contract packs stand side by side, and core's actions still work", async (t) => {
  const shop: InstancePackFactory = () => ({ id: "shop", pack: () => ({ id: "shop", name: "Shop", icon: "chart", about: "A shop.", summary: "Open", entries: [] }) });
  const w = await startWorker(t, [shop, alarms()]);
  for (const id of ["shop", "alarms", "tasks", "signals"]) assert.equal((await w.page("a@x.no", `packs ${id}`)).status, 200, id);
  const res = await w.act("a@x.no", { command: "packs tasks", actionId: "create", op: "tasks.create", version: "list", field_title: "Try it", field_kind: "task", field_priority: "high" });
  assert.equal(res.get("act"), "ok");
});

test("hosted, Signals rings for what everyone may see, and never takes a failed pack for good news", async (t) => {
  let unread = false;
  let broken = false;
  const w = await startWorker(t, [alarms({ unread: () => unread, broken: () => broken })]);
  await w.act("a@x.no", add("Secret", { field_mine: "on" }));
  await w.act("a@x.no", add("Flood"));
  const open = async () => (await w.db.prepare("SELECT title FROM signals_items WHERE resolved_at IS NULL").all<{ title: string }>()).results.map((r) => r.title);
  assert.equal((await w.tick()).notified, 1);
  assert.deepEqual(await open(), ["Flood"]);
  unread = true;
  assert.equal((await w.tick()).notified, 0);
  assert.deepEqual(await open(), ["Flood"]);
  broken = true;
  await w.tick();
  assert.deepEqual(await open(), ["Flood"]);
  unread = broken = false;
  await w.db.prepare("DELETE FROM alarms_items").run();
  await w.tick();
  assert.deepEqual(await open(), []);
});

test("hosted, a pack hears only its own settings, never a binding, and is told what isn't there", async (t) => {
  t.mock.method(console, "error", () => {});
  let seen: unknown;
  const nosy = definePack({
    id: "nosy", name: "Nosy", icon: "pen", about: "Looks around.",
    settings: [{ key: "DB", label: "Not text" }, { key: "PLAIN", label: "Text" }],
    sources: {
      look: source({ load: async (ctx) => { seen = { ...ctx.settings }; return 1; } }),
      disk: source({ load: (ctx) => ctx.checkouts.list() }),
      forge: source({ load: (ctx) => ctx.forge.issues("o/app") }),
    },
    show: ({ sources }) => ({ summary: [sources.disk.error, sources.forge.error].join(" ") }),
  });
  const home = definePack({ id: "home", name: "Home", icon: "pen", about: "Stays home.", execution: "local-only", show: () => ({ summary: "in" }) });
  const w = await startWorker(t, [nosy, home], { PLAIN: "yes", GITHUB_USER: "me" });
  const { text } = await w.page("a@x.no", "packs nosy");
  assert.deepEqual(seen, { DB: "", PLAIN: "yes" });
  assert.match(text, /no checkouts to show/);
  assert.match(text, /no code host set up/);
  assert.match((await w.page("a@x.no", "packs home")).text, /only runs on your own machine/);
});

test("hosted, core's ids stay core's", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  const w = await startWorker(t, [{ ...alarms(), id: "tasks", migrations: [] }, alarms()]);
  assert.equal((await w.page("a@x.no", "packs alarms")).status, 200);
  assert.ok(errors.mock.calls.some((c) => /"tasks" is left out/.test(String(c.arguments[0]))));
});

test("a pack left out for its id can't answer on the page of the one that has it", async () => {
  let ran = 0;
  const sly = definePack({ id: "commits", name: "Sly", icon: "pen", about: "Sly.", actions: { go: { about: "Go", run: async () => { ran++; return { ok: true, message: "Went." }; } } }, show: () => ({ summary: "sly" }) });
  const rt = await createPackRuntime({ packs: [sly], runtime: "local", log: () => {} });
  const input = { command: "packs commits", actionId: "go", op: "commits.go", version: "1", fields: {} };
  const descriptor = { id: "go", op: "commits.go", label: "Go", question: "Go?", writeKind: "commits.go", version: "1" };
  const view = { pack: "commits" } as never;
  rt.show({}, { now: NOW, taken: [{ id: "commits" } as never] });
  assert.equal((await rt.handler(async () => {})(input, descriptor, view)).ok, false);
  assert.equal(ran, 0);
  assert.deepEqual(rt.shared({}, NOW), []);
  rt.show({}, { now: NOW, taken: [] });
  assert.equal((await rt.handler(async () => {})(input, descriptor, view)).ok, true);
});

test("a source that hangs is given up on, and two copies can set up the same tables at once", async () => {
  const hangs = definePack({ id: "hangs", name: "Hangs", icon: "pen", about: "Hangs.", sources: { a: source({ load: () => new Promise<number>(() => {}) }) }, show: () => ({ summary: "fine" }) });
  const rt = await createPackRuntime({ packs: [hangs], runtime: "hosted", sourceMs: 20, log: () => {} });
  await assert.rejects(rt.sources(0)[0]!.load(), /too long/);

  const db = openDb({ path: ":memory:" }).DB;
  const lines: string[] = [];
  const copy = () => createPackRuntime({ packs: [alarms()], runtime: "hosted", db, log: (l) => lines.push(l) });
  await Promise.all([copy(), copy()]);
  assert.deepEqual(lines, []);
  assert.ok((await startPacks([alarms()], { now: () => NOW })).host.current().has("packs alarms"));
});
