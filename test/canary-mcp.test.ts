import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { deploysCanaryPack } from "../src/canary/deploys.ts";
import { callCanaryMcpTool, listCanaryMcpTools, toolNameForOp } from "../src/canary/mcp.ts";
import { workspace, type View } from "../src/canary/pack.ts";
import { createMemoryKv } from "../src/canary/persistence.ts";
import { resolver } from "../src/canary/resolve.ts";
import { createTasksStore, tasksCanaryPack } from "../src/canary/tasks.ts";
import { openDb } from "../src/db.ts";

const home = (): View[] => [
  { command: "now", title: "Now", summary: "2 waiting", layout: "overview", sections: [] },
  { command: "today", title: "Today", summary: "1 due today", layout: "overview", sections: [] },
  { command: "needs", title: "Needs", summary: "2 waiting", layout: "overview", sections: [] },
];

async function setupFor(viewer: string) {
  const db = openDb({ path: ":memory:" });
  const store = createTasksStore(db.DB, { kv: createMemoryKv() });
  await store.migrate();
  await store.create({ title: "Alice secret roadmap", status: "doing", priority: "urgent", private: true }, "alice@example.com");
  await store.create({ title: "Shared bug fix", kind: "bug", status: "doing", priority: "high", repo: "owner/app" }, "alice@example.com");
  const review = await store.create({ title: "Review release notes", status: "next", priority: "normal", repo: "owner/app" }, "alice@example.com");
  await store.upsertRun({ taskId: review.id, status: "handed-off", repo: "owner/app", agent: "claude", pr: "https://github.com/owner/app/pull/10", startedAt: 1000, updatedAt: 2000 });
  const data = await store.list(viewer);
  return workspace("MCP", [tasksCanaryPack({ ...data, viewer }), deploysCanaryPack({ deploys: [] })], home);
}

test("listCanaryMcpTools projects typed read-only schemas and excludes mutating ops", async () => {
  const views = await setupFor("alice@example.com");
  const tools = listCanaryMcpTools(views);
  const names = tools.map((t) => t.name);
  assert.ok(names.includes("dovre_orient"));
  assert.ok(names.includes("dovre_search"));
  assert.ok(names.includes("dovre_tasks_list"));
  assert.ok(names.includes("dovre_tasks_board"));
  assert.ok(names.every((n) => !n.includes("done") && !n.includes("create") && !n.includes("start")));
  assert.ok(tools.every((t) => t.readOnly === true));

  const listTool = tools.find((t) => t.name === "dovre_tasks_list")!;
  assert.deepEqual(listTool.inputSchema.properties.status.enum, ["inbox", "next", "doing", "waiting", "later", "done", "dropped"]);
  assert.equal(listTool.inputSchema.properties.limit.minimum, 1);
  assert.equal(listTool.inputSchema.properties.limit.maximum, 100);
  assert.equal(toolNameForOp({ id: "pack.tasks.list", command: "packs tasks list", title: "", summary: "" }), "dovre_tasks_list");
});

test("callCanaryMcpTool enforces viewer privacy and executes typed queries via Rust/Wasm", async () => {
  const aliceViews = await setupFor("alice@example.com");
  const bobViews = await setupFor("bob@example.com");
  const wasmPath = "dist/canary/resolve.wasm";
  if (!existsSync(wasmPath)) return;
  const engine = resolver(new WebAssembly.Module(readFileSync(wasmPath)));

  const orient = callCanaryMcpTool(aliceViews, engine, "dovre_orient");
  assert.equal(orient.ok, true);
  if (orient.ok) assert.match(orient.text, /Tasks/);

  const aliceSearch = callCanaryMcpTool(aliceViews, engine, "dovre_search", { query: "secret roadmap" });
  assert.equal(aliceSearch.ok, true);
  if (aliceSearch.ok) assert.match(aliceSearch.text, /Alice secret roadmap/);

  const bobSearch = callCanaryMcpTool(bobViews, engine, "dovre_search", { query: "secret roadmap" });
  assert.equal(bobSearch.ok, true);
  if (bobSearch.ok) assert.doesNotMatch(bobSearch.text, /Alice secret roadmap/);

  const listRes = callCanaryMcpTool(bobViews, engine, "dovre_tasks_list", { status: "doing", sort: "priority", limit: 5 });
  assert.equal(listRes.ok, true);
  if (listRes.ok) {
    assert.match(listRes.text, /Shared bug fix/);
    assert.doesNotMatch(listRes.text, /Alice secret roadmap/);
  }

  const boardRes = callCanaryMcpTool(bobViews, engine, "dovre_tasks_board", { stage: "review" });
  assert.equal(boardRes.ok, true);
  if (boardRes.ok) assert.match(boardRes.text, /Review release notes/);

  const badEnum = callCanaryMcpTool(bobViews, engine, "dovre_tasks_list", { status: "bogus" });
  assert.equal(badEnum.ok, false);
  if (!badEnum.ok) assert.equal(badEnum.code, "invalid_arg");

  const refusedWrite = callCanaryMcpTool(aliceViews, engine, "dovre_tasks_done", { id: "T-1" });
  assert.equal(refusedWrite.ok, false);
  if (!refusedWrite.ok) assert.equal(refusedWrite.code, "write_requires_confirm");
});
