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

test("a crashed engine starts afresh, so the next call works", () => {
  // run(1) locks the instance and traps; every later run() on that same instance traps too.
  const crashy = new Uint8Array([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    1, 10, 2, 0x60, 1, 0x7f, 1, 0x7f, 0x60, 0, 1, 0x7f, // (i32) -> i32, () -> i32
    3, 4, 3, 0, 0, 1,
    5, 3, 1, 0, 1,
    6, 6, 1, 0x7f, 1, 0x41, 0, 0x0b,
    7, 56, 5,
    6, ...Buffer.from("memory"), 2, 0,
    9, ...Buffer.from("input_buf"), 0, 0,
    3, ...Buffer.from("run"), 0, 1,
    10, ...Buffer.from("output_ptr"), 0, 2,
    12, ...Buffer.from("max_capacity"), 0, 2,
    10, 37, 3,
    5, 0, 0x41, 0x80, 0x08, 0x0b,
    23, 0, 0x23, 0, 0x04, 0x40, 0, 0x0b, 0x20, 0, 0x41, 1, 0x46, 0x04, 0x40, 0x41, 1, 0x24, 0, 0, 0x0b, 0x41, 0, 0x0b,
    5, 0, 0x41, 0x80, 0x08, 0x0b,
  ]);
  const bridge = createWasmBridge(new WebAssembly.Module(crashy));
  assert.equal(bridge.call("ok"), "");
  assert.throws(() => bridge.call("x"), WebAssembly.RuntimeError);
  assert.equal(bridge.call("ok"), "");
});
