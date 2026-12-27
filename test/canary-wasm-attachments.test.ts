import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { validateBlocks } from "../src/canary/blocks.ts";
import { workspace, type Pack, type View } from "../src/canary/pack.ts";
import { resolver } from "../src/canary/resolve.ts";
import { createSurfaceRegistry } from "../src/canary/surface-registry.ts";
import { createTasksEngine, encodeTasksPayload } from "../src/canary/tasks.ts";
import { createWasmBridge } from "../src/canary/wasm-bridge.ts";
import { html } from "../src/html.ts";

const resolveWasmPath = "dist/canary/resolve.wasm";
const tasksWasmPath = "dist/canary/tasks.wasm";
const home = (): View[] => [
  { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
  { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
];

test("core resolve.wasm stays lean and standalone tasks.wasm uses createWasmBridge", (t) => {
  if (!existsSync(resolveWasmPath) || !existsSync(tasksWasmPath)) {
    t.skip("canary wasm artifacts not built");
    return;
  }
  const resolveBytes = statSync(resolveWasmPath).size;
  const tasksBytes = statSync(tasksWasmPath).size;
  assert.ok(resolveBytes < 115 * 1024, `expected lean microkernel resolve.wasm < 115 KiB, got ${resolveBytes}`);
  assert.ok(tasksBytes < 70 * 1024, `expected tiny tasks.wasm < 70 KiB, got ${tasksBytes}`);

  const resolveBridge = createWasmBridge(new WebAssembly.Module(readFileSync(resolveWasmPath)));
  assert.equal(resolveBridge.dynamic, true);
  for (const mode of ["MARKDOWN\n", "DIFF\n", "LOGS\n", "TABLE\n", "TASKS\n"]) {
    assert.equal(resolveBridge.call(mode), "ERR\tunknown_command\tUnknown engine mode.", mode);
  }

  const tasksModule = new WebAssembly.Module(readFileSync(tasksWasmPath));
  const tasksBridge = createWasmBridge(tasksModule);
  assert.equal(tasksBridge.dynamic, true);
  assert.equal(tasksBridge.legacyCapacity, 0);

  // > 40 KiB payload crosses the standalone attachment bridge cleanly.
  const manyTasks = Array.from({ length: 900 }, (_, i) => ({
    id: i + 1,
    kind: "task",
    status: "next",
    priority: i === 899 ? "urgent" : "low",
    private: false,
    createdBy: `user-${i}@example.com`,
    updatedAt: 1000 + i,
  }));
  assert.ok(encodeTasksPayload(manyTasks, { viewer: "" }).length > 40_000);
  const engine = createTasksEngine(tasksModule);
  const res = engine.queryTasks(manyTasks, { viewer: "", sort: "priority", limit: 3 });
  assert.equal(res.counts.open, 900);
  assert.equal(res.rows[0].index, 899);
});

test("SurfaceRegistry lets packs register custom SSR mounts without touching core", async (t) => {
  if (!existsSync(resolveWasmPath)) {
    t.skip("resolve.wasm not built");
    return;
  }
  const engine = resolver(new WebAssembly.Module(readFileSync(resolveWasmPath)));

  // Custom mount rejected without registration; iframe always rejected.
  assert.throws(
    () => validateBlocks([{ kind: "surface", id: "pq-1", mount: "parquet", fallback: "PAR1" }]),
    /Invalid surface mount/,
  );
  assert.throws(
    () => validateBlocks([{ kind: "surface", id: "bad-1", mount: "iframe", fallback: "x" }]),
    /Invalid surface mount/,
  );

  const parquetPack: Pack = {
    id: "lake",
    name: "Lake",
    icon: "layers",
    about: "Custom surface attachment test",
    entries: [],
    surfaces: {
      parquet: (block) =>
        html`<div class="cx-surface" data-surface-mount="${block.mount}" data-surface-ssr="true"><div class="cx-surface-body">${block.fallback}</div></div>`,
    },
    page: {
      blocks: [
        { kind: "surface", id: "pq-1", mount: "parquet", title: "Footer", fallback: "PAR1 <script>alert(1)</script>" },
      ],
    },
  };
  const views = workspace("Lake", [parquetPack], home);
  const app = createWorkspaceApp(engine, "tok", views);
  const res = await app.fetch(new Request("http://localhost/?q=packs+lake", { headers: { cookie: "dovre_canary=tok" } }));
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /data-surface-mount="parquet"/);
  assert.match(body, /data-surface-ssr="true"/);
  assert.doesNotMatch(body, /<script>alert\(1\)<\/script>/);
  assert.match(body, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

  const reg = createSurfaceRegistry();
  assert.throws(() => reg.register("BAD_NAME!", () => html``), /Invalid surface mount/);
});
