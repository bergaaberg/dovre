/** The Tasks page Dovre draws itself: what it's served as, and what it asks for, run against the real local app. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createLocalWorkspace, type LocalOptions } from "../src/canary/local.ts";
import { cssCloses } from "../src/canary/pack-app.ts";
import type { CommandEngine } from "../src/canary/resolve.ts";
import { createTasksStore } from "../src/canary/tasks.ts";

const ORIGIN = "http://127.0.0.1:4999";
const NOW = Date.parse("2026-12-30T23:30:00Z");
const HOSTILE = `</script><img src=x onerror="alert(1)"> javascript:alert(1)`;
const engine = ((_routes: string[], q: string) => q) as unknown as CommandEngine;

type Task = { id: number; label: string; title: string; notes: string; status: string; priority: string; due: string | null; repo: string; private: boolean; subtasks: { id: number; title: string; done: boolean }[]; after: number[]; run: { is: string; by: string } | null; events: { text: string }[] };
type Answer = { ok: boolean; message?: string; changed?: boolean; undo: unknown[]; made: number[]; state: { today: string; repos: string[]; agents: string[]; tasks: Task[] } };

async function start(t: TestContext, more: Partial<LocalOptions> = {}) {
  const codeDir = mkdtempSync(join(tmpdir(), "dovre-tasks-"));
  t.after(() => rmSync(codeDir, { recursive: true, force: true }));
  mkdirSync(join(codeDir, "shop", ".git"), { recursive: true });
  writeFileSync(join(codeDir, "shop", ".git", "config"), `[remote "origin"]\n\turl = https://github.com/ACME/shop.git\n`);
  const lines: string[] = [];
  const local = await createLocalWorkspace({ packs: [], owners: "ACME", codeDir, token: "secret", port: 4999, engine, timeZone: "Europe/Oslo", now: () => NOW, log: (l) => lines.push(l), ...more });
  const cookie = "dovre_canary=secret";
  const get = async (path: string) => local.fetch(new Request(ORIGIN + path, { headers: { cookie } }));
  const post = (name: string, input: unknown, headers: Record<string, string> = {}) =>
    local.fetch(new Request(`${ORIGIN}/call/tasks/${name}`, { method: "POST", body: JSON.stringify(input), headers: { cookie, origin: ORIGIN, "content-type": "application/json", ...headers } }));
  const ask = async (name: string, input: unknown = null) => {
    const said = (await (await post(name, input)).text()).trim().split("\n").map((l) => JSON.parse(l) as { value?: Answer; done?: true; error?: string });
    assert.ok(said.at(-1)!.done, JSON.stringify(said.at(-1)));
    return said[0]!.value!;
  };
  const change = (...steps: unknown[]) => ask("change", { steps });
  const add = async (title: string, set: object = {}, rest: object = {}) => {
    const a = await change({ do: "add", set: { title, status: "next", ...set }, ...rest });
    return a.state.tasks.find((x) => x.id === a.made[0])!;
  };
  const log = async () => (await local.db.prepare("SELECT kind, target, ok, error FROM actions ORDER BY id").all()).results as { kind: string; target: string; ok: number; error: string | null }[];
  return { ...local, get, post, ask, change, add, log, lines, store: createTasksStore(local.db, { now: () => NOW }) };
}
const task = (a: Answer, id: number) => a.state.tasks.find((t) => t.id === id);

test("Workspace has the page in place of the list and the board, and the blocks are there for the rest", async (t) => {
  const d = await start(t);
  await d.add(HOSTILE, { notes: HOSTILE });
  for (const q of ["packs+tasks", "packs+tasks+board"]) {
    const html = await (await d.get(`/?q=${q}`)).text();
    const [, script] = /class="cx-app" data-app="tasks" data-script="(\/apps\/tasks\/[0-9a-f]{16}\.js)" data-covers/.exec(html)!;
    assert.match(await (await d.get(script!)).text(), /export default async function mount/);
    assert.doesNotMatch(html, /<img src=x/);
    assert.match(html, /cx-app-blocks/);
  }
  const css = /href="(\/apps\/tasks\/[0-9a-f]{16}\.css)"/.exec(await (await d.get("/?q=packs+tasks")).text())![1]!;
  assert.ok(cssCloses(await (await d.get(css)).text()));
  for (const q of ["packs+tasks+show+T-1", "packs+tasks+board+--stage+ready", "packs+tasks&mode=terminal"]) assert.doesNotMatch(await (await d.get(`/?q=${q}`)).text(), /class="cx-app"/, q);
  // It's a module the browser can read.
  const { default: mount } = (await import("../src/canary/tasks/page/page.js" as string)) as { default: unknown };
  assert.equal(typeof mount, "function");
  assert.equal((await d.post("list", null, { origin: "https://evil.example" })).status, 403);
  assert.equal((await d.post("constructor", null)).status, 404);
  assert.equal((await d.get("/apps/tasks/nope.js")).status, 404);
});

test("today is the instance's own, and what was finished before today is left out", async (t) => {
  const d = await start(t);
  const made = await d.add("Done just now", { status: "done" });
  await d.store.create({ title: "Dropped", status: "dropped" }, "local");
  await d.db.prepare("INSERT INTO tasks_items (kind, title, notes, status, priority, area, repo, due, waiting_on, created_by, assignee, private, source, created_at, updated_at, status_at, done_at) SELECT kind, 'Earlier', notes, status, priority, area, repo, due, waiting_on, created_by, assignee, private, source, created_at, updated_at, status_at, ? FROM tasks_items WHERE id = ?").bind(NOW - 3_600_000, made.id).run();
  const { state } = await d.change();
  // Half past eleven in the evening in UTC is the 31st in Oslo, and an hour before that isn't.
  assert.equal(state.today, "2026-12-31");
  assert.deepEqual(state.tasks.map((x) => x.title), ["Done just now"]);
});

test("every change comes with the steps that take it back, and they're writes like any other", async (t) => {
  const d = await start(t);
  const a = await d.add("A", { due: "2027-01-08", notes: "one\ntwo" }, { subtasks: ["x", "y"] });
  const b = await d.add("B"), c = await d.add("C");
  assert.deepEqual((await d.change()).state.tasks.map((x) => x.title), ["C", "B", "A"]);
  const before = JSON.stringify((await d.change()).state.tasks.map(({ events: _, subtasks, ...x }) => ({ ...x, subtasks: subtasks.map((s) => [s.title, s.done]) })));

  const steps: unknown[][] = [
    [{ do: "edit", id: a.id, set: { status: "done", due: null, title: "A <b>", priority: "urgent", repo: "acme/shop" } }],
    [{ do: "subtask", id: a.id, sub: a.subtasks[0]!.id, set: { done: true, title: "x2" }, was: "x" }],
    [{ do: "subtask", id: a.id, sub: a.subtasks[1]!.id, set: null }],
    [{ do: "subtasks.add", id: a.id, titles: ["z", "x"] }],
    [{ do: "after", id: a.id, other: b.id, waits: true }],
    [{ do: "place", id: a.id, before: c.id }],
    [{ do: "place", id: c.id, before: null }],
    [{ do: "own", id: a.id, sub: a.subtasks[1]!.id }],
    [{ do: "add", set: { title: "D" }, subtasks: ["q"] }],
    [{ do: "edit", id: b.id, set: { status: "later" } }, { do: "place", id: b.id, before: null }, { do: "edit", id: c.id, set: { status: "dropped" } }],
  ];
  for (const s of steps) {
    // Subtasks taken away and put back have new ids, so the ones here are looked up again.
    const now = task(await d.change(), a.id)!.subtasks;
    for (const step of s as { sub?: number }[]) if (step.sub) step.sub = now[a.subtasks.findIndex((x) => x.id === step.sub)]!.id;
    const done = await d.change(...s);
    assert.ok(done.ok && done.undo.length, JSON.stringify([s, done.message]));
    const back = await d.change(...done.undo);
    assert.ok(back.ok, JSON.stringify([s, back.message]));
    const after = JSON.stringify(back.state.tasks.map(({ events: _, subtasks, ...x }) => ({ ...x, subtasks: subtasks.map((q) => [q.title, q.done]) })));
    assert.equal(after, before, JSON.stringify(s));
  }
  const log = await d.log();
  assert.ok(log.length > 20 && log.every((l) => l.kind === "tasks.change" && l.ok === 1));
});

test("what someone else changed is never written over, and what was written comes back to the page", async (t) => {
  const d = await start(t);
  const a = await d.add("A", { notes: "old" }, { subtasks: ["x"] });
  const mine = await d.change({ do: "edit", id: a.id, set: { notes: "mine" }, was: { notes: "old" } });
  await d.store.edit(a.id, { notes: "theirs", priority: "low" }, "local");
  for (const steps of [[{ do: "edit", id: a.id, set: { notes: "mine too" }, was: { notes: "mine" } }], mine.undo]) {
    const res = await d.change(...steps);
    assert.deepEqual([res.ok, res.changed, task(res, a.id)!.notes], [false, true, "theirs"]);
  }
  // Someone else's priority is no reason to refuse a title.
  assert.ok((await d.change({ do: "edit", id: a.id, set: { title: "A2" }, was: { title: "A" } })).ok);
  assert.equal((await d.change({ do: "subtask", id: a.id, sub: a.subtasks[0]!.id, set: { title: "z" }, was: "other" })).changed, true);

  // Refused halfway: the page can still take back what was done.
  const half = await d.change({ do: "edit", id: a.id, set: { priority: "high" } }, { do: "edit", id: 999, set: { title: "x" } });
  assert.deepEqual([half.ok, half.undo.length, task(half, a.id)!.priority], [false, 1, "high"]);
  assert.deepEqual((await d.log()).filter((l) => !l.ok).map((l) => l.error), [
    ...Array.from({ length: 3 }, () => "Refused, and nothing was changed."), "Refused halfway: some of it was changed.",
  ]);
  assert.doesNotMatch(JSON.stringify([await d.log(), d.lines]), /mine|theirs|A2/, "what tasks say isn't logged");
});

test("two presses at once both count", async (t) => {
  const d = await start(t);
  const a = await d.add("A", {}, { subtasks: Array.from({ length: 8 }, (_, i) => `s${i}`) });
  await Promise.all(a.subtasks.map((s) => d.change({ do: "subtask", id: a.id, sub: s.id, set: { done: true } })));
  assert.ok(task(await d.change(), a.id)!.subtasks.every((s) => s.done));
});

test("a step that isn't one, a task that isn't theirs and a repo from elsewhere are refused", async (t) => {
  const d = await start(t);
  const a = await d.add("A"), b = await d.add("B");
  const secret = await d.store.create({ title: "Bo's secret", private: true }, "bo@example.com");
  for (const step of [
    null, 7, "x", {}, { do: "drop table" }, { do: "edit", id: "1", set: {} }, { do: "edit", id: a.id, set: { createdBy: "x" } }, { do: "edit", id: a.id, set: { status: "bogus" } },
    { do: "edit", id: a.id, set: JSON.parse(`{"__proto__":"x"}`) }, { do: "edit", id: a.id, set: { due: "2026-02-31" } }, { do: "edit", id: a.id, set: { title: "  " } }, { do: "edit", id: a.id, set: { title: "x".repeat(201) } },
    { do: "edit", id: a.id, set: { repo: "someone/else" } }, { do: "add", set: { title: "" } }, { do: "add", set: { title: "x", repo: "https://evil.example/acme/shop" } },
    { do: "subtasks.add", id: a.id, titles: Array(81).fill("x") }, { do: "after", id: a.id, other: a.id, waits: true },
    { do: "edit", id: secret.id, set: { title: "Mine" } }, { do: "after", id: a.id, other: secret.id, waits: true }, { do: "place", id: a.id, before: secret.id }, { do: "subtasks.add", id: secret.id, titles: ["x"] },
  ]) {
    const res = await d.change(step);
    assert.equal(res.ok, false, JSON.stringify(step));
    assert.deepEqual([res.undo, res.made], [[], []]);
    assert.doesNotMatch(JSON.stringify(res), /secret/);
  }
  await d.change({ do: "after", id: a.id, other: b.id, waits: true });
  assert.equal((await d.change({ do: "after", id: b.id, other: a.id, waits: true })).ok, false, "not in a circle");
  assert.equal((await d.change(...Array(401).fill({ do: "place", id: a.id, before: null }))).ok, false);
  assert.equal((await d.ask("change", null)).ok, false);

  // Taken out of a private task, it's still private.
  const own = await d.add("Mine", {}, { private: true, subtasks: ["part"] });
  const out = await d.change({ do: "own", id: own.id, sub: own.subtasks[0]!.id });
  const part = task(out, out.made[0]!)!;
  assert.deepEqual([part.title, part.private, part.events[0]!.text, task(out, own.id)!.subtasks], ["part", true, `Taken out of T-${own.id}`, []]);
  assert.deepEqual(out.state.tasks.slice(0, 2).map((x) => x.id), [own.id, part.id], "right after the one it came from");
});

test("an agent is started once, from the page, and the task moves to doing", async (t) => {
  const opened: { repo: string; prompt?: string }[] = [];
  const bridge = { choices: async () => [{ id: "session:1", label: "work" }], allPanes: async () => [], sessions: async () => [], interactive: async (repo: string, _cwd: string, it: { prompt?: string }) => { await new Promise((r) => setTimeout(r, 20)); opened.push({ repo, prompt: it.prompt }); } };
  const d = await start(t, { rex: { agents: ["claude"], bridge: bridge as unknown as NonNullable<LocalOptions["rex"]>["bridge"] } });
  const a = await d.add("Mend the till", { repo: "acme/shop" }, { subtasks: ["Find it"] });
  const early = await d.ask("start", { id: a.id, agent: "claude" });
  assert.equal(early.ok, false);
  assert.match(JSON.stringify(early), /Choose a Rex session on the Agents page first/);
  await d.fetch(new Request(`${ORIGIN}/act`, {
    method: "POST", headers: { cookie: "dovre_canary=secret", origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ command: "packs agents", actionId: "rex-session", op: "agents.session", version: "session", field_session: "session:1" }),
  }));
  const none = await d.add("No repo"), own = await d.add("Private", { repo: "acme/shop" }, { private: true });
  assert.deepEqual((await d.change()).state.agents, ["claude"]);
  for (const input of [{ id: none.id, agent: "claude" }, { id: own.id, agent: "claude" }, { id: a.id, agent: "rm -rf" }, { id: 99, agent: "claude" }, null]) assert.equal((await d.ask("start", input)).ok, false, JSON.stringify(input));
  assert.equal(opened.length, 0);
  await Promise.all([d.ask("start", { id: a.id, agent: "claude" }), d.ask("start", { id: a.id, agent: "claude" })]);
  assert.equal(opened.length, 1);
  assert.match(opened[0]!.prompt!, /Mend the till[\s\S]*- \[ \] Find it/);
  const now = task(await d.change(), a.id)!;
  assert.deepEqual([now.status, now.run?.is, now.run?.by], ["doing", "on", "claude"]);
  const log = (await d.log()).filter((l) => l.kind === "tasks.start");
  assert.equal(log.filter((l) => !l.ok).length, 6);
});
