import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createCanary } from "../src/canary/app.ts";
import { catalog } from "../src/canary/model.ts";
import {
  type OperationSpec,
  buildOperations,
  completeFallback,
  completionSeed,
  helpSections,
  parseCanonicalList,
  routesFromOperations,
  serializeOperations,
} from "../src/canary/operations.ts";
import { viewFor, workspace, type CanaryPack } from "../src/canary/pack.ts";
import { resolver } from "../src/canary/resolve.ts";

const headers = { cookie: "dovre_canary=ops-token" };

test("operations schema generates help, routes, completions and embeds zero record IDs", () => {
  const demo = catalog();
  const table = serializeOperations(demo.operations);
  assert.ok(table.includes("OP\tpack.tasks.show\tpacks tasks show\tR\tpos:id:id"));
  assert.ok(table.includes("OP\tpack.tasks.list\tpacks tasks list\tR\tflag:--limit:limit:int:1..100:opt"));
  assert.ok(!table.includes("FJ-82"), "record IDs never enter serialized operation table");
  assert.ok(!table.includes("checkout-415"), "PR record IDs never enter serialized operation table");

  const entry = { id: "1", title: "Item", note: "", group: "All", detail: "" };
  const small: CanaryPack = { id: "items", name: "Items", icon: "tasks", about: "", entries: [entry] };
  const large: CanaryPack = { ...small, entries: Array.from({ length: 500 }, (_, i) => ({ ...entry, id: String(i) })) };
  const mk = (p: CanaryPack) => workspace("T", [p], () => [
    { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
    { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
  ]);
  assert.equal(serializeOperations(mk(large).operations), serializeOperations(mk(small).operations));

  const routes = routesFromOperations(demo.operations);
  assert.ok(routes.includes("packs tasks show <id>"));
  assert.ok(routes.includes("packs tasks list --limit <limit>"));

  const seed = completionSeed(demo.operations);
  assert.ok(seed.includes("packs tasks list"));
  assert.ok(seed.includes("packs tasks list --limit "));

  const help = helpSections(demo.operations);
  assert.ok(help.some((s) => s.title === "Pack commands"));
  assert.ok(help.some((s) => s.title === "Available commands"));
});

test("parseCanonicalList enforces schema membership and integer bounds", () => {
  const demo = catalog();
  assert.deepEqual(parseCanonicalList("packs tasks list", demo.operations), { packCommand: "packs tasks" });
  assert.deepEqual(parseCanonicalList("packs tasks list --limit 10", demo.operations), { packCommand: "packs tasks", limit: 10 });
  assert.equal(parseCanonicalList("packs tasks list --limit 0", demo.operations), undefined);
  assert.equal(parseCanonicalList("packs tasks list --limit 101", demo.operations), undefined);
  assert.equal(parseCanonicalList("packs unknown list --limit 5", demo.operations), undefined);
});

test("buildOperations surfaces 1C mutating ops in help only and excludes them from completion/routes", () => {
  const ops: OperationSpec[] = buildOperations(
    [{ id: "tasks", name: "Tasks", about: "Tasks" }],
    [{ command: "now", title: "Now", summary: "Now" }],
    [{
      id: "pack.tasks.close",
      command: "packs tasks close",
      title: "Close task",
      summary: "Mark done",
      pack: "tasks",
      mutates: true,
      params: [{ name: "id", kind: "id", help: "Task ID" }],
    }],
  );
  assert.ok(!routesFromOperations(ops).some((r) => r.includes("close")));
  assert.ok(!completionSeed(ops).some((c) => c.includes("close")));
  assert.ok(helpSections(ops).some((s) => s.title === "Confirmed actions (browser only)"));
});

test("/api/complete requires canary cookie and returns schema completions", async () => {
  const app = createCanary((routes, q) => routes.find((r) => r === q), "ops-token");
  assert.equal((await app.request("/api/complete?q=packs")).status, 404);
  const res = await app.request("/api/complete?q=packs+tasks+list+--l", { headers });
  assert.equal(res.status, 200);
  const body = await res.json() as { completions: string[] };
  assert.deepEqual(body.completions, completeFallback(catalog().operations, "packs tasks list --l"));
  assert.ok(body.completions.includes("packs tasks list --limit "));
});

test("Rust/Wasm command engine returns structured errors and handles completion parity when built", async () => {
  const wasmPath = "dist/canary/resolve.wasm";
  if (!existsSync(wasmPath)) return;
  const engine = resolver(new WebAssembly.Module(readFileSync(wasmPath)));
  const demo = catalog();
  const app = createCanary(engine, "ops-token", demo);

  const ok = await app.request("/api/view?q=dovre+packs+tasks+list+--limit+2", { headers });
  assert.equal(ok.status, 200);
  const okBody = await ok.json() as { command: string };
  assert.equal(okBody.command, "packs tasks list --limit 2");
  assert.equal(viewFor(demo, okBody.command)?.summary, "Showing 2 of 4");

  const bad = await app.request("/api/view?q=packs+tasks+list+--limit+0", { headers });
  assert.equal(bad.status, 400);
  const badBody = await bad.json() as { code: string; error: string };
  assert.equal(badBody.code, "invalid_arg");
  assert.match(badBody.error, /between 1 and 100/);

  const termBad = await (await app.request("/?q=packs+tasks+list+--limit+0&mode=terminal", { headers })).text();
  assert.match(termBad, /between 1 and 100/);

  const comp = await (await app.request("/api/complete?q=packs+tasks+list+--l", { headers })).json() as { completions: string[] };
  assert.deepEqual(comp.completions, ["packs tasks list --limit "]);
});
