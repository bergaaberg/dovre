import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { type AnyPack, definePack, source } from "../src/canary/contract.ts";
import { createWorkspaceHost } from "../src/canary/host.ts";
import { createPackRuntime } from "../src/canary/pack-runtime.ts";
import { openDb } from "../src/db.ts";

const NOW = Date.parse("2026-12-28T12:00:00Z");
type Note = { id: number; title: string; done: number; owner: string };

/** A pack as someone outside core would write one: a table, a source, a list, two writes. */
function notesPack(o: { broken?: () => boolean } = {}) {
  return definePack({
    id: "notes",
    name: "Notes",
    icon: "pen",
    about: "Things to remember.",
    shortcut: "n",
    settings: [{ key: "NOTES_LABEL", label: "Heading", defaultValue: "Open" }],
    migrations: [{ id: "1", sql: "CREATE TABLE notes_items (id INTEGER PRIMARY KEY, title TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, owner TEXT NOT NULL DEFAULT '')" }],
    sources: {
      items: source({
        load: async (ctx) => {
          if (o.broken?.()) throw new Error("notes are unreachable");
          return (await ctx.db.prepare("SELECT id, title, done, owner FROM notes_items ORDER BY id").all<Note>()).results;
        },
        isEmpty: (items) => items.length === 0,
      }),
      label: source({ load: async (ctx) => ctx.settings.NOTES_LABEL }),
    },
    actions: {
      add: {
        about: "Add a note",
        clicks: "once",
        run: async (ctx, { fields, viewer }) => {
          await ctx.db.prepare("INSERT INTO notes_items (title, owner) VALUES (?, ?)").bind(fields.title, viewer ?? "").run();
          return { ok: true, message: "Added." };
        },
      },
      done: {
        about: "Finish a note",
        run: async (ctx, { target }) => {
          const r = await ctx.db.prepare("UPDATE notes_items SET done = 1 WHERE id = ? AND done = 0").bind(Number(target.id)).run();
          return r.meta.changes ? { ok: true, message: "Done." } : { ok: false, message: "It was already done." };
        },
      },
    },
    show: ({ sources, viewer, now }) => {
      const open = (sources.items.data ?? []).filter((n) => !n.done && (!n.owner || n.owner === viewer));
      return {
        summary: `${open.length} open`,
        entries: open.map((n) => ({
          id: `N-${n.id}`, title: n.title, note: "Open", detail: n.title, group: sources.label.data ?? "Open",
          actions: [{ do: "done", id: "done", label: "Finish", question: "Finish this note?", version: "open", target: { id: String(n.id) } }],
        })),
        page: {
          blocks: [{ kind: "metrics", items: [{ label: "Open", value: String(open.length) }] }],
          actions: [{ do: "add", id: "add", label: "Add", question: "Add this note?", version: "1", fields: [{ name: "title", label: "Title", kind: "text", required: true }] }],
        },
        home: { attention: open.filter((n) => !n.owner).map((n) => ({ id: `N-${n.id}`, kind: "pending_decision", title: n.title, timestamp: now, command: `packs notes show N-${n.id}` })) },
      };
    },
  });
}

const simple = (id: string, more: Partial<AnyPack> = {}): AnyPack =>
  definePack({ id, name: id, icon: "pen", about: "A pack.", show: () => ({ summary: "fine" }), ...more });

async function start(packs: AnyPack[], more: { env?: Record<string, string>; noDb?: boolean } = {}) {
  const lines: string[] = [];
  const db = openDb({ path: ":memory:" });
  const runtime = await createPackRuntime({ packs, runtime: "local", env: more.env, ...(more.noDb ? {} : { db: db.DB }), now: () => NOW, log: (l) => lines.push(l) });
  const host = await createWorkspaceHost({ repos: ["o/a"], owners: "o", now: () => NOW, packs: runtime });
  const app = createWorkspaceApp((_routes, q) => q, "secret", host.current(), undefined, { db: db.DB, handle: runtime.handler(host.refresh) }, host);
  const headers = { host: "127.0.0.1:4849", cookie: "dovre_canary=secret" };
  const get = (q: string) => app.request(`http://127.0.0.1:4849/?q=${encodeURIComponent(q)}`, { headers });
  const act = async (body: Record<string, string>) => {
    const res = await app.request("http://127.0.0.1:4849/act", {
      method: "POST",
      headers: { ...headers, origin: "http://127.0.0.1:4849", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body),
    });
    return new URL(res.headers.get("location") ?? "/", "http://x").searchParams;
  };
  return { host, db: db.DB, lines, get, act };
}

const add = (title: string) => ({ command: "packs notes", actionId: "add", op: "notes.add", version: "1", field_title: title });

test("a pack from outside core reads, shows and writes, with its own table and settings", async () => {
  const t = await start([notesPack()], { env: { NOTES_LABEL: "To remember", OTHER_SECRET: "x" } });
  assert.equal((await t.act(add("Buy milk"))).get("act"), "ok");
  const page = await (await t.get("packs notes show N-1")).text();
  assert.match(page, /Buy milk/);
  assert.match(page, /To remember/);
  assert.match(t.host.current().get("now")!.sections[0].rows[0].title, /Buy milk/);
  assert.equal(t.host.current().defaultClicks.get("notes.done"), "twice", "a write asks twice unless it says once");

  const done = { command: "packs notes show N-1", actionId: "done", op: "notes.done", version: "open" };
  assert.equal((await t.act({ ...done, target: "999" })).get("act"), "ok", "the target is the page's, not the form's");
  assert.equal(t.host.current().get("packs notes")!.summary, "0 open");
  const log = await t.db.prepare("SELECT kind, ok FROM actions ORDER BY id").all<{ kind: string; ok: number }>();
  assert.deepEqual(log.results.map((r) => [r.kind, Number(r.ok)]), [["notes.add", 1], ["notes.done", 1]]);
});

test("a source that fails keeps its last data and is marked stale, never empty", async () => {
  let broken = false;
  const t = await start([notesPack({ broken: () => broken })]);
  await t.act(add("Keep me"));
  broken = true;
  await t.host.refresh("notes:items");
  assert.equal(t.host.statuses()["notes:items"].state, "stale");
  assert.equal(t.host.current().get("packs notes")!.summary, "1 open");
  assert.match(t.host.current().get("now")!.summary, /Stale: Notes/);
});

test("what's one viewer's own isn't in the shared view or another's", async () => {
  const t = await start([notesPack()]);
  await t.db.prepare("INSERT INTO notes_items (title, owner) VALUES ('Mine', 'a@x.no')").run();
  await t.host.refresh("notes:items");
  assert.ok(t.host.forViewer("a@x.no").has("packs notes show N-1"));
  assert.ok(!t.host.forViewer("b@x.no").has("packs notes show N-1"));
  assert.ok(!t.host.current().has("packs notes show N-1"));
});

test("a pack that fails is its own page, and the others carry on", async () => {
  let title = "fine";
  const odd = simple("odd", { show: () => ({ page: { blocks: [{ kind: "metrics", items: [{ label: title, value: "1" }] }] } }) });
  const t = await start([
    simple("throws", { show: () => { throw new Error("no luck"); } }),
    simple("lost", { show: () => ({ page: { blocks: [], actions: [{ do: "nope", id: "x", label: "X", question: "X?", version: "1" }] } }) }),
    simple("link", { show: () => ({ page: { blocks: [{ kind: "metrics", items: [{ label: "A", value: "1", command: "packs gone" }] }] } }) }),
    odd,
    notesPack(),
  ]);
  const views = () => t.host.current();
  for (const id of ["throws", "lost", "link"]) assert.equal(views().get(`packs ${id}`)!.summary, "Can't be shown", id);
  assert.notEqual(views().get("packs odd")!.summary, "Can't be shown");

  title = "<script>alert(1)</script>";
  await t.act(add("Still here"));
  assert.equal(views().get("packs odd")!.summary, "Can't be shown");
  assert.equal(views().get("packs notes")!.summary, "1 open");
  assert.equal(t.lines.filter((l) => l.startsWith("Pack odd:")).length, 1, "logged once, not per refresh");

  title = "fine again";
  await t.host.refresh("notes:items");
  assert.notEqual(views().get("packs odd")!.summary, "Can't be shown", "it comes back by itself");
});

test("hostile text comes out inert", async () => {
  const t = await start([notesPack()]);
  await t.act(add("<script>alert(1)</script>"));
  await t.act(add("javascript:alert(1)"));
  for (const q of ["packs notes", "now", "packs notes show N-1"]) {
    assert.doesNotMatch(await (await t.get(q)).text(), /<script>alert|href="javascript:/, q);
  }
});

test("a pack that can't run says why, reads nothing and takes no writes", async () => {
  let reads = 0;
  const sources = { a: { load: async () => ++reads } };
  const t = await start([
    simple("setup", { sources, settings: [{ key: "SETUP_URL", label: "URL", required: true }] }),
    simple("cloud", { sources, execution: "hosted-only" }),
    simple("tables", { sources, migrations: [{ id: "1", sql: "CREATE TABLE other_things (id INTEGER)" }] }),
  ]);
  const why = async (id: string) => (await (await t.get(`packs ${id}`)).text());
  assert.match(await why("setup"), /SETUP_URL/);
  assert.match(await why("cloud"), /only runs hosted/);
  assert.match(await why("tables"), /couldn.{1,6}t be set up/);
  assert.equal(reads, 0);

  const n = await start([notesPack()], { noDb: true });
  assert.match(await (await n.get("packs notes")).text(), /needs a database/);
  assert.equal((await n.act(add("x"))).get("act"), "err");
});

test("ids and shortcuts that clash don't stop the host", async () => {
  const t = await start([simple("commits"), simple("one", { shortcut: "q" }), simple("two", { shortcut: "q" }), simple("one"), simple("Bad Id")]);
  assert.equal(t.host.current().jumps.get("packs one"), "q");
  assert.ok(t.host.current().has("packs two") && !t.host.current().jumps.has("packs two"));
  assert.equal(t.lines.length, 3);
});

test("a pack without migrations can't reach the database, and gets only its own settings", async () => {
  let seen: unknown;
  const t = await start([simple("nosy", { sources: { a: { load: async (ctx) => { seen = { ...ctx.settings }; return ctx.db; } } } })], { env: { GITHUB_TOKEN: "t" } });
  assert.deepEqual(seen, {});
  assert.match(t.host.statuses()["nosy:a"].error ?? "", /needs migrations/);
});
