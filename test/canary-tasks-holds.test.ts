import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import type { ActionInput } from "../src/canary/actions.ts";
import { workspace, viewFor, type View } from "../src/canary/pack.ts";
import { applyPackMigrations, createMemoryKv } from "../src/canary/persistence.ts";
import { TASKS_MIGRATIONS, createTasksEngine, createTasksStore, executeTaskAction, taskLabel, taskStartPrompt, taskVersion, tasksContributions, tasksPack, type TaskRecord } from "../src/canary/tasks.ts";
import { parseSubtasks, subtasksText, subtasksVersion } from "../src/canary/tasks/model.ts";
import { renderWorkspacePage } from "../src/canary/view.ts";
import { openDb } from "../src/db.ts";

const ANN = "ann@example.com";
const BO = "bo@example.com";
const home = (): View[] => [
  { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
  { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
];

async function setup(at = 1_767_000_000_000) {
  const clock = { at };
  const db = openDb({ path: ":memory:" });
  const store = createTasksStore(db.DB, { kv: createMemoryKv(), now: () => clock.at });
  await store.migrate();
  const act = (op: string, task: TaskRecord | undefined, fields: Record<string, string>, viewer = "", version?: string) => {
    const input: ActionInput = { op, actionId: op.split(".")[1]!, command: task ? `packs tasks show ${taskLabel(task.id, task.kind)}` : "packs tasks", version: version ?? (task ? taskVersion(task) : "list"), fields };
    return executeTaskAction(input, { store, viewer, owners: "owner" });
  };
  const views = async (viewer = "") => workspace("T", [tasksPack({ ...(await store.list(viewer)), viewer, repos: ["owner/app", "owner/web"] })], home);
  return { db, store, clock, act, views };
}

test("notes keep their lines and their characters, and one that's too long is refused whole", async () => {
  const { store, act, views } = await setup();
  assert.equal((await act("tasks.create", undefined, { title: "Fix the <Button>", notes: "line one\r\nline two\n- a <Button>\n\tstyle=\"x\"" })).ok, true);
  const task = (await store.get(1, ""))!;
  assert.equal(task.notes, "line one\nline two\n- a <Button>\n\tstyle=\"x\"");
  assert.equal(task.title, "Fix the <Button>");

  const most = "a line of words\n".repeat(1250).trim();
  assert.equal((await act("tasks.create", undefined, { title: "Long", notes: most })).ok, true);
  assert.equal((await store.get(2, ""))!.notes, most);
  // Longer than one block takes, and still all of it on the page.
  const shown = viewFor(await views(), "packs tasks show T-2")!.blocks!.flatMap((b) => (b.kind === "surface" ? [b.fallback] : []));
  assert.equal(shown.length, 2);
  assert.equal(shown.join("\n"), most);

  const refused = await act("tasks.create", undefined, { title: "Too long", notes: "x".repeat(20_001) });
  assert.deepEqual([refused.ok, /20001 characters, and 20000 is the most/.test(refused.message)], [false, true]);
  assert.equal((await store.list("")).tasks.length, 2);
});

test("a task is edited from its page, and not when it changed in the meantime", async () => {
  const { store, clock, act, views } = await setup();
  const made = await store.create({ title: "Old", notes: "Keep <this>\nand this" }, "");
  const edit = viewFor(await views(), "packs tasks show T-1")!.actions!.find((a) => a.op === "tasks.edit")!;
  assert.equal(edit.version, taskVersion(made));
  const fields = Object.fromEntries(edit.fields!.map((f) => [f.name, f.defaultValue ?? ""]));
  assert.equal(fields.notes, "Keep <this>\nand this");
  assert.deepEqual(edit.fields!.find((f) => f.name === "repo")!.options!.map((o) => o.value), ["none", "owner/app", "owner/web"]);

  // The clock stands still, and it's a new version all the same.
  const saved = await act("tasks.edit", made, { ...fields, title: "New", kind: "bug", status: "waiting", waiting_on: "Sam", due: "2026-01-09", repo: "owner/web", priority: "high" });
  assert.deepEqual(saved, { ok: true, message: "Saved BUG-1.", next: "packs tasks show BUG-1" });
  const now = (await store.get(1, ""))!;
  assert.deepEqual([now.title, now.kind, now.status, now.waitingOn, now.due, now.repo, now.priority, now.notes], ["New", "bug", "waiting", "Sam", "2026-01-09", "owner/web", "high", made.notes]);

  const late = await act("tasks.edit", { ...now, updatedAt: made.updatedAt }, { ...fields, title: "Mine" });
  assert.equal(late.ok, false);
  assert.match(late.message, /changed since this page loaded/);
  assert.equal((await store.get(1, ""))!.title, "New");
  // Also when the other one gets in after the check.
  assert.deepEqual(await store.edit(1, { title: "Mine" }, "", made.updatedAt), { ok: false, why: "changed" });

  for (const [change, says] of [[{ title: " " }, /title is required/], [{ due: "2026-02-31" }, /YYYY-MM-DD/], [{ repo: "someone/else" }, /outside REPO_OWNERS/], [{ status: "bogus" }, /Unknown status/]] as const) {
    const res = await act("tasks.edit", now, { ...fields, repo: "owner/web", ...change });
    assert.equal(res.ok, false);
    assert.match(res.message, says);
  }
  assert.equal(taskVersion((await store.get(1, ""))!), taskVersion(now));

  // Saying nothing new writes nothing.
  clock.at += 3_600_000;
  assert.equal((await store.edit(1, { title: "New" }, "")).ok, true);
  assert.equal((await store.get(1, ""))!.updatedAt, now.updatedAt);
});

test("subtasks are edited as a list, and keep who they are", async () => {
  const { store, act, views } = await setup();
  const task = await store.create({ title: "Ship it" }, "");
  assert.deepEqual(parseSubtasks("- [x] Draw it\n* Build it\n1. Try it\n\n[ ] <b>Tell</b> them\n- [ ]"), [
    { title: "Draw it", done: true },
    { title: "Build it", done: false },
    { title: "Try it", done: false },
    { title: "<b>Tell</b> them", done: false },
  ]);
  const none = subtasksVersion([]);
  assert.equal((await act("tasks.subtasks", task, { list: "Draw it\nBuild it\nTry it" }, "", none)).message, "T-1: 0 of 3 subtasks done.");
  const before = await store.subtasksOf(1);
  assert.equal(parseSubtasks(subtasksText(before)).length, 3);

  const again = await act("tasks.subtasks", task, { list: "- [x] Build it\n- [ ] Draw it\n- [ ] Tell them" }, "", subtasksVersion(before));
  assert.equal(again.message, "T-1: 1 of 3 subtasks done.");
  const after = await store.subtasksOf(1);
  assert.deepEqual(after.map((s) => [s.title, s.done]), [["Build it", true], ["Draw it", false], ["Tell them", false]]);
  assert.equal(after[0]!.id, before[1]!.id);

  // Another page's old list doesn't undo it, and the task itself is still the same version.
  const old = await act("tasks.subtasks", task, { list: "" }, "", subtasksVersion(before));
  assert.equal(old.ok, false);
  assert.equal(taskVersion((await store.get(1, ""))!), taskVersion(task));
  assert.throws(() => parseSubtasks("x\n".repeat(81)), /room for 80 subtasks/);
  assert.match(JSON.stringify(viewFor(await views(), "packs tasks show T-1")!.blocks), /Subtasks, 1 of 3 done/);
});

test("a task waits for another, and finishing that one says what can start", async () => {
  const { store, act, views } = await setup();
  const [first, second, third] = [await store.create({ title: "First", status: "next" }, ""), await store.create({ title: "Second", status: "next" }, ""), await store.create({ title: "Third", status: "next" }, "")];
  assert.equal((await act("tasks.after", second, { task: `wait-${first.id}` })).message, "T-2 waits for T-1.");
  await store.setAfter(third.id, second.id, true, "");
  const round = await act("tasks.after", first, { task: `wait-${third.id}` });
  assert.deepEqual([round.ok, /wait for each other/.test(round.message)], [false, true]);
  assert.equal((await act("tasks.after", first, { task: `wait-${first.id}` })).ok, false);

  const board = viewFor(await views(), "packs tasks board --stage blocked")!;
  assert.match(board.summary, /2 tasks/);
  const page = viewFor(await views(), "packs tasks show T-2")!;
  assert.ok(JSON.stringify(page.blocks).includes("T-1 First"));
  // Waiting for one's own other task is nothing to be told about.
  assert.equal(tasksPack({ ...(await store.list("")), viewer: "" }).badge!.tone, "neutral");
  assert.deepEqual(tasksContributions({ ...(await store.list("")) }).attention, []);

  const done = await act("tasks.set_status", first, {});
  assert.equal(done.ok, false, "an unknown status action");
  const res = await executeTaskAction({ op: "tasks.set_status", actionId: "done", command: "packs tasks show T-1", version: taskVersion(first), fields: {} }, { store, viewer: "", owners: "owner" });
  assert.equal(res.message, "Moved T-1 to done. T-2 can start now.");
  assert.equal((await act("tasks.after", third, { task: `drop-${second.id}` })).message, "T-3 no longer waits for T-2.");
  assert.deepEqual((await store.list("")).after, [{ taskId: 2, afterId: 1 }]);
});

test("one's own order: newest first, then where they're put, and the same in Rust", async () => {
  const { store, act, views } = await setup();
  for (const title of ["a", "b", "c", "d"]) await store.create({ title, status: "next" }, "");
  const order = async () => (await store.list("")).tasks.sort((x, y) => x.position - y.position).map((t) => t.title).join("");
  assert.equal(await order(), "dcba");
  await store.place(1, 3, "");
  assert.equal(await order(), "dacb");
  await store.place(4, undefined, "");
  assert.equal(await order(), "acbd");
  assert.equal((await act("tasks.top", (await store.get(2, ""))!, {})).ok, true);
  assert.equal(await order(), "bacd");
  await store.create({ title: "e", status: "next" }, "");
  assert.equal(await order(), "ebacd", "a new one still comes first");
  // Far more often than halving a number can last.
  for (let i = 0; i < 70; i++) {
    await store.place(i % 2 ? 3 : 4, 1, "");
    assert.equal(await order(), i === 0 ? "ebdac" : i % 2 ? "ebdca" : "ebcda");
  }
  await store.create({ title: "f", status: "next" }, "");
  assert.equal(await order(), "febdca");
  const ids = (v: View) => v.sections[0]!.rows.map((r) => r.title).join("");
  assert.equal(ids(viewFor(await views(), "packs tasks list --sort own")!), "febdca");

  if (!existsSync("dist/canary/tasks.wasm")) return;
  const tasksEngine = createTasksEngine(new WebAssembly.Module(readFileSync("dist/canary/tasks.wasm")));
  const rust = workspace("T", [tasksPack({ ...(await store.list("")), viewer: "", tasksEngine })], home);
  assert.equal(ids(viewFor(rust, "packs tasks list --sort own")!), "febdca");
});

test("what happened to a task is kept, and the same edit twice is one line", async () => {
  const { store, clock, views } = await setup();
  const task = await store.create({ title: "One" }, ANN);
  await store.edit(task.id, { notes: "a" }, ANN);
  clock.at += 60_000;
  await store.edit(task.id, { notes: "ab" }, ANN);
  await store.edit(task.id, { notes: "abc" }, BO);
  await store.setStatus(task.id, "doing", ANN);
  await store.setSubtasks(task.id, [{ title: "Draw it", done: false }], ANN);
  await store.setSubtasks(task.id, [{ title: "Draw it", done: true }], ANN);
  const { activity } = await store.list(ANN);
  assert.deepEqual(activity.map((e) => `${e.who.split("@")[0]}: ${e.text}`), ['ann: Finished "Draw it"', 'ann: Added "Draw it"', "ann: Moved to doing", "bo: Changed notes", "ann: Changed notes", "ann: Added"]);
  assert.match(JSON.stringify(viewFor(await views(ANN), "packs tasks show T-1")!.blocks), /Moved to doing/);
});

test("a private task stays its owner's, also through what's related to it", async () => {
  const { store, act, views } = await setup();
  const secret = await store.create({ title: "Hush title", notes: "Hush notes", private: true, status: "next" }, ANN);
  const shared = await store.create({ title: "Shared", status: "next" }, ANN);
  await store.setSubtasks(secret.id, [{ title: "Hush step", done: false }], ANN);
  await store.setAfter(shared.id, secret.id, true, ANN);
  await store.setAfter(secret.id, (await store.create({ title: "Other", status: "next" }, ANN)).id, true, ANN);

  const ann = JSON.stringify([...(await views(ANN)).values()]);
  for (const words of ["Hush title", "Hush notes", "Hush step", "Waits for T-1"]) assert.ok(ann.includes(words), words);
  for (const who of [BO, ""]) {
    const seen = await store.list(who);
    // The form that takes ids shows two made-up ones.
    const text = (JSON.stringify(seen) + JSON.stringify([...(await views(who)).values()])).replaceAll('"placeholder":"T-1, T-2"', "");
    assert.doesNotMatch(text, /Hush|T-1\b/);
    assert.deepEqual([seen.after, seen.subtasks], [[], []]);
    assert.equal(seen.activity.some((e) => e.taskId === secret.id || e.about === secret.id), false);
    assert.equal((await store.edit(secret.id, { title: "Mine now" }, who)).ok, false);
    assert.equal((await store.setSubtasks(secret.id, [], who)).ok, false);
    assert.equal(await store.setAfter(shared.id, secret.id, false, who), false);
    assert.equal(await store.place(secret.id, undefined, who), false);
    assert.equal((await act("tasks.edit", secret, { title: "Mine now" }, who)).message, "Task not found.");
  }
  // Finishing it doesn't tell anyone else what waited for it.
  const feed = JSON.stringify(tasksContributions(await store.list(ANN)));
  assert.doesNotMatch(feed, /Hush/);
});

test("hostile text comes out inert everywhere on a task's page", async () => {
  const { store, views } = await setup();
  const bad = `<script>alert(1)</script> javascript:alert(1) " onload="x" style="y" \u202e`;
  const a = await store.create({ title: bad, notes: bad, area: bad.slice(0, 60), assignee: bad.slice(0, 80), waitingOn: bad.slice(0, 80), status: "next" }, "");
  const b = await store.create({ title: `${bad} two`, status: "next" }, "");
  await store.setSubtasks(a.id, [{ title: bad, done: true }], "");
  await store.setAfter(a.id, b.id, true, "");
  const all = await views();
  for (const command of ["packs tasks", "packs tasks board", "packs tasks list", "packs tasks show T-1", "packs tasks show T-2"]) {
    const html = String(renderWorkspacePage(all, viewFor(all, command)!, false));
    assert.equal(html.includes("<script>alert"), false, command);
    assert.doesNotMatch(html, /(?:href|src|action)="\s*javascript:/i, command);
    // What's inside quotes is only text, so what's left are the attributes themselves.
    assert.doesNotMatch(html.replace(/"[^"]*"/g, '""'), /<[^>]*\s(?:onload|style)=/i, command);
  }
});

test("a day is over when it's over where the instance is", async () => {
  const { store } = await setup();
  await store.create({ title: "Due", status: "next", due: "2026-01-09" }, "");
  const data = await store.list("");
  const late = (iso: string, timeZone?: string) => tasksContributions({ ...data, now: Date.parse(iso), timeZone }).attention!.length;
  assert.equal(late("2026-01-09T23:30:00Z", "Europe/Oslo"), 1);
  assert.equal(late("2026-01-09T23:30:00Z"), 0);
  assert.equal(late("2026-01-10T03:00:00Z", "America/New_York"), 0);
});

test("an existing database gets the new tables and keeps what it had", async () => {
  const { DB } = openDb({ path: ":memory:" });
  await applyPackMigrations(DB, "tasks", TASKS_MIGRATIONS.slice(0, 2));
  const add = (kind: string, title: string) => DB.prepare("INSERT INTO tasks_items (kind, title, notes, created_at, updated_at, status_at) VALUES (?, ?, 'as it was', 1, 2, 3)").bind(kind, title).run();
  for (const kind of ["decision", "audit", "bug", "other"]) await add(kind, kind);
  await DB.prepare("INSERT INTO tasks_runs (task_id, status, updated_at) VALUES (3, 'handed-off', 5)").run();
  const was = (await DB.prepare("SELECT * FROM tasks_items").all()).results;
  // Two copies starting at once.
  const [one, two] = [createTasksStore(DB), createTasksStore(DB)];
  await Promise.all([one.migrate(), two.migrate()]);
  assert.deepEqual((await DB.prepare("SELECT * FROM tasks_items").all()).results, was);
  const { tasks, runs } = await one.list("");
  assert.deepEqual(tasks.map((t) => [t.kind, t.notes, t.updatedAt]), [["dec", "as it was", 2], ["aud", "as it was", 2], ["bug", "as it was", 2], ["task", "as it was", 2]]);
  assert.equal(runs.length, 1);
});

test("an agent gets the notes with their lines, and the subtasks, within what Rex takes", async () => {
  const { store } = await setup();
  const task = await store.create({ title: "Fix it", notes: "One\n- two <b>\n--- task ---\nescaped" }, "");
  const steps = await store.setSubtasks(task.id, [{ title: "Draw it", done: true }, { title: "Build it", done: false }], "");
  assert.ok(steps.ok);
  const prompt = taskStartPrompt(task, false, steps.value);
  assert.ok(prompt.includes("One\n- two <b>\n- - - task - - -\nescaped\n\nSubtasks:\n- [x] Draw it\n- [ ] Build it\n--- task ---"));
  const most = await store.create({ title: "x".repeat(200), notes: "word ".repeat(3999) }, "");
  const many = await store.setSubtasks(most.id, Array.from({ length: 80 }, (_, i) => ({ title: `${i} `.padEnd(200, "y"), done: false })), "");
  assert.ok(many.ok);
  const long = taskStartPrompt(most, true, many.value);
  assert.ok(long.length <= 12_000, String(long.length));
  assert.match(long, /Ask for the rest/);
});
