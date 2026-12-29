import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadOutsidePacks, packPaths } from "../scripts/canary-packs.ts";
import { type AnyPack, definePack, details, source } from "../src/canary/contract.ts";
import { startPacks, type TestPacksOptions } from "../src/canary/contract-testing.ts";
import { createWorkspaceHost } from "../src/canary/host.ts";
import { createPackRuntime } from "../src/canary/pack-runtime.ts";
import { createForgeService } from "../src/canary/services.ts";

const NOW = Date.parse("2026-12-28T12:00:00Z");
type Note = { id: number; title: string; done: number; owner: string };

/** A pack as someone outside core would write one: a table, a source, a list, two writes. */
function notesPack(o: { broken?: () => boolean; closed?: () => boolean } = {}) {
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
    details: details({
      load: async (ctx, { id }) => {
        if (o.closed?.()) throw new Error("the notes are closed");
        const row = await ctx.db.prepare("SELECT title FROM notes_items WHERE id = ?").bind(Number(id.slice(2))).first<{ title: string }>();
        return { letters: row?.title.length ?? 0 };
      },
      show: ({ data, ui }) => ({
        facts: [{ label: "Letters", value: data.letters }],
        actions: [ui.act("done", { id: "done-now", label: "Finish now", target: { id: "1" } })],
      }),
    }),
    actions: {
      add: {
        about: "Add a note",
        clicks: "twice",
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
    show: ({ sources, viewer, now, ui }) => {
      const open = (sources.items.data ?? []).filter((n) => !n.done && (!n.owner || n.owner === viewer));
      return {
        summary: `${open.length} open`,
        entries: open.map((n) => ui.record({
          id: `N-${n.id}`, title: n.title, note: "Open", group: sources.label.data ?? "Open",
          actions: [ui.act("done", { label: "Finish", question: "Finish this note?", version: "open", target: { id: n.id } })],
        })),
        page: {
          blocks: [ui.table({ items: open, id: (n) => n.id, opens: (n) => `N-${n.id}`, columns: [{ label: "Note", value: (n) => n.title }] })],
          actions: [ui.act("add", { label: "Add", question: "Add this note?", fields: [ui.field.text("title", { label: "Title", required: true })] })],
        },
        home: { attention: open.filter((n) => !n.owner).map((n) => ({ id: `N-${n.id}`, kind: "pending_decision", title: ui.text(n.title), timestamp: now, command: ui.link(`N-${n.id}`) })) },
      };
    },
  });
}

const simple = (id: string, more: Partial<AnyPack> = {}): AnyPack =>
  definePack({ id, name: id, icon: "pen", about: "A pack.", show: () => ({ summary: "fine" }), ...more });

const start = (packs: AnyPack[], more: TestPacksOptions = {}) => startPacks(packs, { now: () => NOW, ...more });

const add = (title: string) => ({ command: "packs notes", actionId: "add", op: "notes.add", version: "1", field_title: title });

test("a pack from outside core reads, shows and writes, with its own table and settings", async () => {
  const t = await start([notesPack()], { env: { NOTES_LABEL: "To remember", OTHER_SECRET: "x" } });
  assert.equal((await t.act(add("Buy milk"))).get("act"), "ok");
  const page = await (await t.get("packs notes show N-1")).text();
  assert.match(page, /Buy milk/);
  assert.match(page, /To remember/);
  assert.match(t.host.current().get("now")!.sections[0].rows[0].title, /Buy milk/);
  assert.equal(t.host.current().defaultClicks.get("notes.done"), "once", "a write takes one press");
  assert.equal(t.host.current().defaultClicks.get("notes.add"), "twice", "unless it says twice");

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
    simple("later", { show: (async () => ({ summary: "late" })) as never }),
    simple("lost", { show: () => ({ page: { blocks: [], actions: [{ do: "nope", id: "x", label: "X", question: "X?", version: "1" }] } }) }),
    simple("link", { show: () => ({ page: { blocks: [{ kind: "metrics", items: [{ label: "A", value: "1", command: "packs gone" }] }] } }) }),
    odd,
    notesPack(),
  ]);
  const views = () => t.host.current();
  for (const id of ["throws", "later", "lost", "link"]) assert.equal(views().get(`packs ${id}`)!.summary, "Can't be shown", id);
  assert.notEqual(views().get("packs odd")!.summary, "Can't be shown");
  assert.doesNotMatch(await (await t.get("packs throws")).text(), /no luck/, "everyone signed in can read the page");
  assert.ok(t.lines.includes("Pack throws: no luck"));
  assert.ok(t.lines.some((l) => /^Pack later: show must answer at once/.test(l)));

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
  assert.doesNotMatch(await why("tables"), /other_things|must be named/);
  assert.ok(t.lines.some((l) => /^Pack tables: Its tables couldn't be set up: ./.test(l)), "the log says what was wrong");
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

test("a pack with an id Tasks has taken over is refused, and the log says who has it", async () => {
  const lines: string[] = [];
  const packs = await createPackRuntime({ packs: [simple("todo"), simple("fine")], runtime: "local", now: () => NOW, log: (l) => lines.push(l) });
  const host = await createWorkspaceHost({ repos: ["o/a"], owners: "o", now: () => NOW, packs, loadTasks: async () => ({ tasks: [], runs: [] }) });
  assert.ok(!host.current().has("packs todo"));
  assert.ok(host.current().has("packs tasks") && host.current().has("packs fine"));
  assert.deepEqual(lines, ['Pack todo: left out, because Dovre\'s own Tasks has the id "todo". Give the pack another id.']);
});

test("a change that only one person sees reaches open pages, and the same data again doesn't", async () => {
  let title = "Mine";
  const loop: { self?: unknown } = {};
  let cyclic = false;
  const t = await start([
    simple("own", {
      sources: { items: { load: async () => (cyclic ? loop : [{ owner: "a@x.no", title }]) } },
      show: ({ sources, viewer }) => ({ summary: viewer && Array.isArray(sources.items!.data) ? (sources.items!.data as { title: string }[])[0]!.title : "Nothing" }),
    }),
  ]);
  let events = 0;
  t.host.hub.subscribe(() => events++);
  await t.host.refresh("own:items");
  assert.equal(events, 0);
  title = "Mine, changed";
  await t.host.refresh("own:items");
  assert.equal(events, 1);
  assert.match(t.host.forViewer("a@x.no").get("packs own")!.summary, /changed/);
  assert.equal(t.host.current().get("packs own")!.summary, "Nothing");
  loop.self = loop;
  cyclic = true;
  await t.host.refresh("own:items");
  assert.equal(t.host.forViewer("a@x.no").get("packs own")!.summary, "Nothing", "data that can't be written down doesn't stop the workspace");
});

test("a pack without migrations can't reach the database, and gets only its own settings", async () => {
  let seen: unknown;
  const t = await start([simple("nosy", { sources: { a: { load: async (ctx) => { seen = { ...ctx.settings }; return ctx.db; } } } })], { env: { GITHUB_TOKEN: "t" } });
  assert.deepEqual(seen, {});
  assert.match(t.host.statuses()["nosy:a"].error ?? "", /needs migrations/);
});

test("a record reads its details when it's opened, and says so when it can't", async () => {
  let closed = false;
  const t = await start([notesPack({ closed: () => closed })]);
  await t.act(add("Buy milk"));
  assert.doesNotMatch(await (await t.get("packs notes")).text(), /Letters/);
  assert.match(await (await t.get("packs notes show N-1")).text(), /Letters<\/dt><dd>8/);

  closed = true;
  const page = await (await t.get("packs notes show N-1")).text();
  assert.match(page, /Buy milk/);
  assert.match(page, /details couldn/);
  assert.doesNotMatch(page, /notes are closed/, "the reason is in the log only");
  await t.get("packs notes show N-1");
  assert.equal(t.lines.filter((l) => /notes are closed/.test(l)).length, 1);

  const late = { command: "packs notes show N-1", actionId: "done-now", op: "notes.done", version: "1" };
  assert.equal((await t.act(late)).get("act"), "err", "a write from the details needs them read");
  closed = false;
  assert.equal((await t.act(late)).get("act"), "ok");
});

test("details can't link out of the pack or put up an unknown action", async () => {
  const record = { entries: [{ id: "A", title: "A", note: "", detail: "A", group: "All" }] };
  const t = await start([
    simple("out", { show: () => record, details: { load: async () => 1, show: () => ({ blocks: [{ kind: "metrics", items: [{ label: "Elsewhere", value: "1", command: "packs commits" }] }] }) } }),
    simple("odd", { show: () => record, details: { load: async () => 1, show: ({ ui }) => ({ actions: [ui.act("nope", { label: "Nope" })] }) } }),
  ]);
  for (const id of ["out", "odd"]) {
    const page = await (await t.get(`packs ${id} show A`)).text();
    assert.match(page, /details couldn/, id);
    assert.doesNotMatch(page, /Elsewhere|Nope/, id);
  }
});

test("the host's services reach a pack's sources, and one that's missing says so", async () => {
  const calls: string[] = [];
  const github = {
    rest: async (path: string) => {
      calls.push(path);
      const row = { number: 7, title: "Fix <Button>", state: "open", html_url: "javascript:x", labels: [{ name: "bug" }, null], assignees: null, updated_at: "2026-12-01T00:00:00Z", body: "Why" };
      return (path.includes("?") ? [row, { ...row, number: 8, pull_request: {} }, null, "x"] : row) as never;
    },
  };
  const forge = createForgeService({ github, host: "ghe.example", owners: "o" });
  const pack = simple("issues", {
    sources: { open: { load: (ctx) => ctx.forge.issues("O/a") }, out: { load: (ctx) => ctx.checkouts.list() } },
    show: ({ sources, ui }) => ({ entries: ((sources.open as { data: { number: number; title: string }[] | null }).data ?? []).map((i) => ui.record({ id: i.number, title: i.title, group: "Open" })) }),
  });
  const t = await start([pack], { services: { forge } });
  assert.deepEqual([...t.host.current().keys()].filter((k) => k.startsWith("packs issues show")), ["packs issues show 7"]);
  assert.match(await (await t.get("packs issues")).text(), /Fix ‹Button›/);
  assert.match(t.host.statuses()["issues:out"].error ?? "", /no checkouts/);

  assert.equal((await forge.issue("o/a", 7)).url, "https://ghe.example/o/a/issues/7", "the link is built, not taken from the answer");
  await assert.rejects(forge.issue("o/a", 9), /no such issue/);
  const before = calls.length;
  for (const repo of ["x/a", "o/..", "o/a/../../user", "o", "o/a?x=1"]) await assert.rejects(forge.issues(repo), /isn't one/, repo);
  assert.equal(calls.length, before, "a repo that isn't ours is never asked for");
});

test("packs are loaded from the modules named, and a bad one doesn't stop the rest", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dovre-packs-"));
  try {
    writeFileSync(join(dir, "good.mjs"), 'export const packs = [{ id: "good", name: "Good", icon: "pen", about: "Fine.", show: () => ({ summary: "all well" }) }];');
    writeFileSync(join(dir, "none.mjs"), "export default 1;");
    writeFileSync(join(dir, "breaks.mjs"), 'throw new Error("no luck");');
    const { packs, problems } = await loadOutsidePacks(packPaths(" none.mjs, breaks.mjs,, gone.mjs,good.mjs"), dir);
    assert.deepEqual(packs.map((p) => p.id), ["good"]);
    assert.equal(problems.length, 3);
    const t = await start(packs);
    assert.equal(t.host.current().get("packs good")!.summary, "all well");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A pack from JavaScript, or one whose types nobody checked. */
const unchecked = (id: string, more: Record<string, unknown>) => ({ ...simple(id), ...more }) as unknown as AnyPack;

test("a pack with an icon Dovre doesn't have says so, and every page still opens", async () => {
  const flags = unchecked("flags", { show: () => ({ summary: "s", home: { attention: [{ id: "a", kind: "pending_decision", title: "T", timestamp: NOW, command: "packs flags", icon: "no-such-icon" }] } }) });
  const t = await start([unchecked("odd", { icon: "no-such-icon" }), unchecked("none", { icon: undefined }), flags, notesPack()]);
  assert.equal(t.host.current().get("packs flags")!.summary, "Can't be shown");
  for (const q of ["now", "needs", "packs", "packs notes"]) assert.equal((await t.get(q)).status, 200, q);
  for (const id of ["odd", "none"]) assert.match(await (await t.get(`packs ${id}`)).text(), /icon Dovre doesn/, id);
  assert.equal((await t.act(add("Still here"))).get("act"), "ok");
});

test("a source or an action that isn't one stops its own pack, not the host", async () => {
  let reads = 0;
  const t = await start([
    unchecked("empty", { sources: { a: null, b: { load: async () => ++reads } } }),
    unchecked("noload", { sources: { a: { label: "A" } } }),
    unchecked("norun", { actions: { go: null } }),
    unchecked("settings", { settings: [null] }),
    unchecked("notake", { ingest: {} }),
    unchecked("nolimit", { ingest: { take: async () => ({ status: 200 }), maxBytes: NaN } }),
    null as unknown as AnyPack,
    notesPack(),
  ]);
  for (const id of ["empty", "noload", "norun", "settings", "notake", "nolimit"]) {
    assert.equal(t.host.current().get(`packs ${id}`)!.summary, "Not running", id);
    assert.ok(t.lines.some((l) => l.startsWith(`Pack ${id}:`)), id);
  }
  assert.equal(reads, 0);
  assert.equal((await t.act(add("Still here"))).get("act"), "ok");
});

test("what a pack shows can't take another pack's place or draw for it", async () => {
  const t = await start([
    unchecked("grabs", { show: () => ({ summary: "fine", replaces: ["commits", "notes"], surfaces: { diff: () => "x" }, defaultClicks: { "notes.add": "once" } }) }),
    notesPack(),
  ]);
  for (const id of ["commits", "notes", "grabs"]) assert.ok(t.host.current().has(`packs ${id}`), id);
  assert.equal(t.host.current().get("packs grabs")!.summary, "fine");
  assert.equal(t.host.current().surfaceRenderers.size, 0);
  assert.equal(t.host.current().defaultClicks.get("notes.add"), "twice");
});

test("what an action throws stays in Dovre's log", async () => {
  const show: AnyPack["show"] = ({ ui }) => ({ page: { blocks: [], actions: [ui.act("go", { label: "Go", question: "Go?" })] } });
  let reads = 0;
  const t = await start([
    simple("writes", { sources: { a: { load: async () => ++reads } }, actions: { go: { about: "Go", run: async () => { throw new Error("secret-token-42"); } } }, show }),
    unchecked("mute", { actions: { go: { about: "Go", run: async () => undefined } }, show }),
  ]);
  const before = reads;
  for (const id of ["writes", "mute"]) {
    const said = await t.act({ command: `packs ${id}`, actionId: "go", op: `${id}.go`, version: "1" });
    assert.equal(said.get("act"), "err", id);
    assert.match(said.get("msg")!, /check before you try again/, id);
    assert.doesNotMatch(said.get("msg")!, /secret-token|undefined/, id);
  }
  assert.equal(reads, before + 1, "it may have come some of the way, so the pack is read again");
  const logged = await t.db.prepare("SELECT error FROM actions").all<{ error: string }>();
  assert.equal(logged.results.length, 2);
  assert.doesNotMatch(JSON.stringify(logged.results), /secret-token/);
  assert.ok(t.lines.includes("Pack writes: go failed: secret-token-42"));
});
