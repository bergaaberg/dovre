import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { recentActions } from "../src/actions/deploys.ts";
import { validateBlocks } from "../src/canary/blocks.ts";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { viewFor, workspace, type Pack, type View } from "../src/canary/pack.ts";
import {
  applyPackMigrations,
  createMemoryKv,
  scopedKv,
  validatePackMigrationSql,
} from "../src/canary/persistence.ts";
import { resolver } from "../src/canary/resolve.ts";
import {
  createTasksStore,
  executeTaskAction,
  taskLabel,
  taskVersion,
  tasksPack,
  tasksContributions,
  type RexLaunchRequest,
} from "../src/canary/tasks.ts";
import { renderWorkspacePage } from "../src/canary/view.ts";
import { openDb } from "../src/db.ts";

const postHeaders = {
  cookie: "dovre_canary=tok",
  origin: "http://localhost",
  "content-type": "application/x-www-form-urlencoded",
};

const home = (): View[] => [
  { command: "now", title: "Now", summary: "Now", layout: "overview", sections: [] },
  { command: "today", title: "Today", summary: "Today", layout: "overview", sections: [] },
];

async function setupSeeded() {
  let clock = 1_767_000_000_000;
  const now = () => (clock += 1000);
  const db = openDb({ path: ":memory:" });
  const kv = createMemoryKv({ now });
  const store = createTasksStore(db.DB, { kv, now });
  await store.migrate();

  const t1 = await store.create({ title: "Alice secret roadmap", notes: "Confidential", status: "doing", priority: "urgent", repo: "owner/app", private: true }, "Alice@Example.com");
  const t2 = await store.create({ title: "Shared bug fix", kind: "bug", status: "doing", priority: "high", repo: "owner/app", due: "2026-01-01" }, "alice@example.com");
  const t3 = await store.create({ title: "Bob private note", status: "next", priority: "low", private: true }, "bob@example.com");
  const t4 = await store.create({ title: "Shared review item", status: "next", priority: "normal", repo: "owner/app" }, "alice@example.com");
  await store.upsertRun({ taskId: t4.id, status: "handed-off", repo: "owner/app", agent: "codex", pr: "https://github.com/owner/app/pull/12", startedAt: now(), updatedAt: now() });
  return { db, kv, store, now, t1, t2, t3, t4 };
}

test("D1/KV persistence boundary enforces pack prefixes, idempotent migrations, and todo imports", async () => {
  const { db, kv, store } = await setupSeeded();
  assert.deepEqual(await store.migrate(), []);
  assert.throws(() => validatePackMigrationSql("tasks", "CREATE TABLE other_items (id INT)"), /expected prefix "tasks_"/);
  assert.throws(() => validatePackMigrationSql("tasks", "PRAGMA foreign_keys = OFF"), /Forbidden SQL/);
  await assert.rejects(() => applyPackMigrations(db.DB, "tasks", [{ id: "bad", sql: "CREATE TABLE other_x (id INT)" }]));

  const tKv = scopedKv(kv, "tasks");
  const otherKv = scopedKv(kv, "deploys");
  await tKv.put("mode", "board");
  assert.equal(await tKv.get("mode"), "board");
  assert.equal(await otherKv.get("mode"), null);
  assert.equal(await kv.get("tasks:mode"), "board");
  await store.setPrefs("alice@example.com", { sort: "due", stage: "review" });
  assert.deepEqual(await store.getPrefs("ALICE@example.com"), { sort: "due", stage: "review" });
  assert.deepEqual(await store.getPrefs("bob@example.com"), {});

  const first = await store.importTodos([{ id: 10, title: "Legacy item", area: "ops" }, { id: 11, title: "Done item", done: true }], "alice@example.com");
  const second = await store.importTodos([{ id: 10, title: "Legacy item" }, { id: 11, title: "Done item", done: true }], "alice@example.com");
  assert.equal(first, 2);
  assert.equal(second, 0);
});

test("strict viewer privacy isolates private tasks across views, feeds, and actions", async () => {
  const { store, t1, t2, t3, t4 } = await setupSeeded();
  const rawAlice = await store.list("alice@example.com");
  const rawBob = await store.list("bob@example.com");
  const rawAnon = await store.list("");

  const aliceViews = workspace("T", [tasksPack({ ...rawAlice, viewer: "alice@example.com" })], home);
  const bobViews = workspace("T", [tasksPack({ ...rawBob, viewer: "bob@example.com" })], home);
  const anonViews = workspace("T", [tasksPack({ ...rawAnon, viewer: "" })], home);

  const l1 = taskLabel(t1.id, t1.kind);
  const l2 = taskLabel(t2.id, t2.kind);
  const l3 = taskLabel(t3.id, t3.kind);
  const l4 = taskLabel(t4.id, t4.kind);

  assert.ok(viewFor(aliceViews, `packs tasks show ${l1}`));
  assert.ok(viewFor(aliceViews, `packs tasks show ${l2}`));
  assert.equal(viewFor(aliceViews, `packs tasks show ${l3}`), undefined);

  assert.equal(viewFor(bobViews, `packs tasks show ${l1}`), undefined);
  assert.ok(viewFor(bobViews, `packs tasks show ${l2}`));
  assert.ok(viewFor(bobViews, `packs tasks show ${l3}`));

  assert.equal(viewFor(anonViews, `packs tasks show ${l1}`), undefined);
  assert.equal(viewFor(anonViews, `packs tasks show ${l3}`), undefined);
  assert.ok(viewFor(anonViews, `packs tasks show ${l2}`));
  assert.ok(viewFor(anonViews, `packs tasks show ${l4}`));

  // Shared feeds never include private tasks even if passed in.
  const allRows = [...rawAlice.tasks, ...rawBob.tasks];
  const contrib = tasksContributions({ tasks: allRows, runs: [...rawAlice.runs, ...rawBob.runs] });
  const text = JSON.stringify(contrib);
  assert.doesNotMatch(text, /Alice secret roadmap|Bob private note/);
  assert.match(text, /Shared bug fix/);

  // Bob cannot mutate Alice's private task singly or in bulk.
  const singleRes = await executeTaskAction(
    { command: `packs tasks show ${l1}`, actionId: "done", op: "tasks.set_status", version: taskVersion(t1), fields: {} },
    { store, viewer: "bob@example.com", owners: "owner" },
  );
  assert.equal(singleRes.ok, false);
  const bulkRes = await executeTaskAction(
    { command: "packs tasks", actionId: "bulk-status", op: "tasks.bulk_status", version: "list", fields: { ids: `${l2}, ${l1}`, status: "done" } },
    { store, viewer: "bob@example.com", owners: "owner" },
  );
  assert.equal(bulkRes.ok, false);
  assert.equal((await store.get(t1.id, "alice@example.com"))?.status, "doing");

  // Private task exposes no start-agent action and refuses direct execution.
  const privateDetail = viewFor(aliceViews, `packs tasks show ${l1}`)!;
  assert.ok(!privateDetail.actions?.some((a) => a.op === "tasks.start_agent"));
  const refusedRex = await executeTaskAction(
    { command: `packs tasks show ${l1}`, actionId: "start-agent", op: "tasks.start_agent", version: taskVersion(t1), fields: { harness: "codex" } },
    { store, viewer: "alice@example.com", owners: "owner", launchRex: async () => ({ ok: true }) },
  );
  assert.equal(refusedRex.ok, false);
  assert.match(refusedRex.message, /Private tasks cannot start a shared agent/);
});

test("typed OperationSpec flags resolve/complete via Rust/Wasm and drive board/list/detail parity", async () => {
  const { store, t2, t4 } = await setupSeeded();
  const aliceData = await store.list("alice@example.com");
  const views = workspace("T", [tasksPack({ ...aliceData, viewer: "alice@example.com" })], home);

  const listView = viewFor(views, "packs tasks list --status doing --kind bug --sort priority --limit 5")!;
  assert.equal(listView.layout, "list");
  assert.equal(listView.summary, "Showing 1 of 3");
  const boardView = viewFor(views, "packs tasks board")!;
  assert.equal(boardView.layout, "board");
  const reviewBoard = viewFor(views, "packs tasks board --stage review")!;
  assert.equal(reviewBoard.summary, "Review · 1 tasks");
  assert.ok(JSON.stringify(reviewBoard).includes(taskLabel(t4.id, t4.kind)));
  assert.ok(!JSON.stringify(listView).includes(taskLabel(t4.id, t4.kind)));
  assert.ok(JSON.stringify(listView).includes(taskLabel(t2.id, t2.kind)));

  const html = String(renderWorkspacePage(views, boardView, false, false));
  assert.doesNotMatch(html, /\sstyle="/i);

  const wasmPath = "dist/canary/resolve.wasm";
  if (!existsSync(wasmPath)) return;
  const engine = resolver(new WebAssembly.Module(readFileSync(wasmPath)));

  const okList = engine.resolve(views.operations, "dovre packs tasks list --status doing --kind bug --sort priority --limit 5");
  assert.equal(okList.ok, true);
  if (okList.ok) assert.equal(okList.command, "packs tasks list --status doing --kind bug --sort priority --limit 5");

  const okBoard = engine.resolve(views.operations, "packs tasks board --stage ready");
  assert.equal(okBoard.ok, true);
  if (okBoard.ok) assert.equal(okBoard.command, "packs tasks board --stage ready");

  const badStatus = engine.resolve(views.operations, "packs tasks list --status bogus");
  assert.equal(badStatus.ok, false);
  if (!badStatus.ok) assert.equal(badStatus.code, "invalid_arg");

  const badSort = engine.resolve(views.operations, "packs tasks list --sort bogus");
  assert.equal(badSort.ok, false);
  if (!badSort.ok) assert.equal(badSort.code, "invalid_arg");

  const flagComp = engine.complete(views.operations, "packs tasks list ");
  assert.ok(flagComp.some((c) => c.includes("--status ")));
  assert.ok(flagComp.some((c) => c.includes("--kind ")));
  assert.ok(flagComp.some((c) => c.includes("--sort ")));
  const statusVals = engine.complete(views.operations, "packs tasks list --status ");
  assert.ok(statusVals.includes("packs tasks list --status doing"));

  const writeRefused = engine.resolve(views.operations, "packs tasks done T-1");
  assert.equal(writeRefused.ok, false);
  if (!writeRefused.ok) assert.equal(writeRefused.code, "write_requires_confirm");
});

test("replaces: ['todo'] hides mock todo pack without breaking workspace", async () => {
  const { store } = await setupSeeded();
  const mockTodo: Pack = {
    id: "todo",
    name: "My list",
    icon: "list",
    about: "Legacy list",
    entries: [{ id: "1", title: "Old item", note: "", group: "All", detail: "" }],
  };
  const aliceData = await store.list("alice@example.com");
  const views = workspace("T", [mockTodo, tasksPack({ ...aliceData, viewer: "alice@example.com" })], home);
  assert.equal(views.has("packs todo"), false);
  assert.equal(views.has("packs tasks"), true);
  assert.equal(views.replaced.get("todo"), "tasks");
  const dir = JSON.stringify(views.get("packs"));
  assert.match(dir, /Tasks/);
  assert.doesNotMatch(dir, /My list/);
});

test("POST /act executes create, stale-checked status, bulk update, and Rex launch handoff with audit redaction", async () => {
  const { db, store, now, t2 } = await setupSeeded();
  const launches: RexLaunchRequest[] = [];
  const makeViews = async () => workspace("T", [tasksPack({ ...(await store.list("alice@example.com")), viewer: "alice@example.com" })], home);
  let views = await makeViews();
  const app = createWorkspaceApp((routes, q) => routes.find((r) => r === q), "tok", views, undefined, {
    db: db.DB,
    handle: async (input) => executeTaskAction(input, {
      store,
      viewer: "alice@example.com",
      owners: "owner",
      now,
      launchRex: async (req) => {
        launches.push(req);
        return { ok: true };
      },
    }),
  });

  // Create private task -> audit/message must not leak its title.
  const createBody = new URLSearchParams({
    command: "packs tasks",
    actionId: "create",
    op: "tasks.create",
    version: "list",
    field_title: "Ultra private draft",
    field_kind: "adr",
    field_priority: "high",
    field_private: "on",
  });
  const createRes = await app.request("/act", { method: "POST", headers: postHeaders, body: createBody.toString() });
  assert.equal(createRes.status, 303);
  const createMsg = new URL(createRes.headers.get("location")!, "http://localhost").searchParams.get("msg") ?? "";
  assert.match(createMsg, /Created private task ADR-/);
  assert.doesNotMatch(createMsg, /Ultra private draft/);

  // Stale version rejected before handler runs.
  const l2 = taskLabel(t2.id, t2.kind);
  const staleRes = await app.request("/act", {
    method: "POST",
    headers: postHeaders,
    body: new URLSearchParams({ command: `packs tasks show ${l2}`, actionId: "done", op: "tasks.set_status", version: "stale" }).toString(),
  });
  assert.equal(staleRes.status, 303);
  assert.equal(new URL(staleRes.headers.get("location")!, "http://localhost").searchParams.get("act"), "err");

  // Launch Rex on shared task -> persists starting run and passes fenced prompt.
  const rexRes = await app.request("/act", {
    method: "POST",
    headers: postHeaders,
    body: new URLSearchParams({
      command: `packs tasks show ${l2}`,
      actionId: "start-agent",
      op: "tasks.start_agent",
      version: taskVersion(t2),
      field_harness: "claude",
    }).toString(),
  });
  assert.equal(rexRes.status, 303);
  assert.equal(new URL(rexRes.headers.get("location")!, "http://localhost").searchParams.get("act"), "ok");
  assert.equal(launches.length, 1);
  assert.equal(launches[0].repo, "owner/app");
  assert.equal(launches[0].harness, "claude");
  assert.match(launches[0].prompt, /--- task ---/);
  assert.match(launches[0].prompt, /tasks_claim/);
  const updatedList = await store.list("alice@example.com");
  assert.equal(updatedList.runs.find((r) => r.taskId === t2.id)?.status, "starting");

  // Bulk status update works cleanly.
  const bulkRes = await app.request("/act", {
    method: "POST",
    headers: postHeaders,
    body: new URLSearchParams({
      command: "packs tasks",
      actionId: "bulk-status",
      op: "tasks.bulk_status",
      version: "list",
      field_ids: l2,
      field_status: "done",
    }).toString(),
  });
  assert.equal(bulkRes.status, 303);
  assert.equal(new URL(bulkRes.headers.get("location")!, "http://localhost").searchParams.get("act"), "ok");
  assert.equal((await store.get(t2.id, "alice@example.com"))?.status, "done");

  const log = await recentActions(db.DB, 10);
  assert.ok(log.some((entry) => entry.kind === "tasks.create" && entry.ok));
  assert.ok(log.some((entry) => entry.kind === "tasks.start" && entry.ok));
  assert.ok(log.some((entry) => entry.kind === "tasks.bulk" && entry.ok));
  assert.ok(!JSON.stringify(log).includes("Ultra private draft"));
  void views;
});

test("more tasks than a page takes are cut, in the list and on the board, and it says so", async () => {
  const db = openDb({ path: ":memory:" });
  const store = createTasksStore(db.DB, { kv: createMemoryKv(), now: () => 1_767_000_000_000 });
  await store.migrate();
  for (let i = 0; i < 201; i++) await store.create({ title: `Task ${i}`, kind: "task", status: "next", priority: "normal" }, "");
  const views = workspace("Many", [tasksPack({ ...(await store.list("")), viewer: "" })], home);
  const blocksOf = (command: string) => validateBlocks(viewFor(views, command)!.blocks);
  for (const command of ["packs tasks", "packs tasks list"]) {
    const table = blocksOf(command).find((b) => b.kind === "table");
    assert.ok(table?.kind === "table");
    assert.deepEqual([table.title, table.rows.length], ["Tasks, first 200 of 201", 200], command);
  }
  const board = blocksOf("packs tasks board").find((b) => b.kind === "columns");
  assert.ok(board?.kind === "columns");
  const ready = board.columns.find((c) => c.title.startsWith("Ready"))!;
  assert.deepEqual([ready.title, ready.items.length], ["Ready, first 200 of 201", 200]);
});
