import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { openView, workspace } from "../src/canary/pack.ts";
import {
  composePlugins,
  createJsonEngine,
  defaultSurfacePlugins,
  jsonPlugin,
  type JsonSource,
} from "../src/canary/plugins.ts";
import { renderSurface } from "../src/canary/render-surface.ts";
import { resolver } from "../src/canary/resolve.ts";

let cachedMods:
  | {
      jsonWasm: WebAssembly.Module;
      resolveWasm: WebAssembly.Module;
      jsonEngine: ReturnType<typeof createJsonEngine>;
      core: ReturnType<typeof resolver>;
    }
  | undefined;

function loadMods(t: TestContext) {
  if (!existsSync("dist/canary/json.wasm") || !existsSync("dist/canary/resolve.wasm")) {
    t.skip("dist/canary/*.wasm not built (run pnpm canary:build first)");
    return undefined;
  }
  if (!cachedMods) {
    const jsonWasm = new WebAssembly.Module(readFileSync("dist/canary/json.wasm"));
    const resolveWasm = new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm"));
    cachedMods = {
      jsonWasm,
      resolveWasm,
      jsonEngine: createJsonEngine(jsonWasm),
      core: resolver(resolveWasm),
    };
  }
  return cachedMods;
}

test("json.wasm stays lean (< 70 KiB) and core resolve.wasm stays untouched", (t) => {
  if (!loadMods(t)) return;
  const jsonSize = statSync("dist/canary/json.wasm").size;
  const resolveSize = statSync("dist/canary/resolve.wasm").size;
  assert.ok(jsonSize < 70 * 1024, `expected json.wasm < 70 KiB, got ${jsonSize} bytes`);
  assert.ok(resolveSize <= 110 * 1024, `expected resolve.wasm <= 110 KiB, got ${resolveSize} bytes`);
});

test("inferSchema handles nested JSON, NDJSON mixed-type drift, parse errors, and max nesting depth", (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const { jsonEngine } = mods;

  const ndjson = [
    '{"user":{"email":"a@b.co"},"price":10,"tags":["a","b"]}',
    '{"user":{"email":null},"price":"free","tags":["c"]}',
    "{bad-line",
  ].join("\n");
  const report = jsonEngine.inferSchema(ndjson);
  assert.equal(report.ok, true);
  if (report.ok) {
    assert.equal(report.format, "ndjson");
    assert.equal(report.records, 2);
    assert.equal(report.parseErrors, 1);
    assert.equal(report.mixedFields, 1);
    const price = report.fields.find((f) => f.path === "$.price");
    assert.ok(price && price.mixed && price.types === "number|string" && price.seen === 2);
    const email = report.fields.find((f) => f.path === "$.user.email");
    assert.ok(email && !email.mixed && email.nulls === 1 && email.sample === "a@b.co");
  }

  const deep = `${"[".repeat(70)}${"]".repeat(70)}`;
  const deepRes = jsonEngine.inferSchema(deep);
  assert.equal(deepRes.ok, false);
  if (!deepRes.ok) assert.equal(deepRes.code, "max_depth");

  const truncated = jsonEngine.inferSchema('{"a": [1, 2');
  assert.equal(truncated.ok, false);
  if (!truncated.ok) assert.equal(truncated.code, "invalid_json");
});

test("queryJson evaluates nested paths, wildcards, indices, quoted keys, and rejects invalid paths", (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const { jsonEngine } = mods;
  const doc = '{"a.b":7,"user":{"email":"hi@dovre.dev"},"items":[{"name":"one","price":10},{"name":"two","price":20}]}';

  assert.deepEqual(jsonEngine.queryJson("$.user.email", doc), {
    ok: true,
    count: 1,
    truncated: false,
    matches: [{ recordIndex: 0, type: "string", value: "hi@dovre.dev" }],
  });
  assert.deepEqual(jsonEngine.queryJson("$.items[].price", doc), {
    ok: true,
    count: 2,
    truncated: false,
    matches: [
      { recordIndex: 0, type: "number", value: "10" },
      { recordIndex: 0, type: "number", value: "20" },
    ],
  });
  assert.deepEqual(jsonEngine.queryJson("$.items[1].name", doc), {
    ok: true,
    count: 1,
    truncated: false,
    matches: [{ recordIndex: 0, type: "string", value: "two" }],
  });
  assert.deepEqual(jsonEngine.queryJson('$["a.b"]', doc), {
    ok: true,
    count: 1,
    truncated: false,
    matches: [{ recordIndex: 0, type: "number", value: "7" }],
  });
  const bad = jsonEngine.queryJson("$.[", doc);
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.equal(bad.code, "invalid_path");
});

test("renderSurface renders custom json SSR surface and escapes XSS", (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const composed = composePlugins(defaultSurfacePlugins({ json: mods.jsonWasm }));
  const rendered = String(
    renderSurface(
      {
        kind: "surface",
        id: "json-xss",
        mount: "json",
        title: "Event",
        fallback: '{\n  "html": "<script>alert(1)</script>",\n  "n": 42,\n  "ok": true,\n  "err": null\n}',
        props: { format: "json" },
      },
      mods.core,
      composed.surfaces,
    ),
  );
  assert.ok(rendered.includes('data-surface-ssr="true"'));
  assert.ok(rendered.includes('data-surface-mount="json"'));
  assert.ok(rendered.includes('data-tok="key"'));
  assert.ok(rendered.includes('data-tok="str"'));
  assert.ok(rendered.includes('data-tok="num"'));
  assert.ok(rendered.includes('data-tok="bool"'));
  assert.ok(rendered.includes('data-tok="null"'));
  assert.ok(rendered.includes('data-tok="punct"'));
  assert.ok(!rendered.includes("<script>"), "script tag must be HTML-escaped");
  assert.ok(rendered.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
});

test("jsonPlugin supports pagination, open-by-name, control sanitization, traversal refusal, and error logging", async (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const logged = t.mock.method(console, "error", () => {});
  const docs = new Map<string, string>([
    ["events_2026.ndjson", '{"id":1,"price":10}\n{"id":2,"price":"free"}\n'],
    ["extra.json", '{"note":"a\u202eb\u0085c"}'],
  ]);
  const source: JsonSource = {
    listDocs: async () => ({
      docs: [{ name: "events_2026.ndjson", bytes: 42, note: "Daily stream" }],
      more: true,
    }),
    readDoc: async (name) => {
      if (name === "boom.json") throw new Error("source read failed");
      return docs.get(name);
    },
  };

  const composed = composePlugins([jsonPlugin({ wasm: mods.jsonWasm, source })]);
  const ws = workspace("JSON Test", composed.packsFor({ now: Date.now() }), () => [
    { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
    { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
  ]);

  // Listing shows 1+ and More documents hint.
  const list = await openView(ws, "packs json");
  assert.equal(list.view?.summary, "1+ documents");
  assert.ok(list.view?.blocks?.some((b) => b.kind === "properties" && b.title === "More documents"));

  // Resolves valid doc name and refuses traversal.
  assert.equal(mods.core.resolve(ws.operations, "packs json doc events_2026.ndjson").ok, true);
  assert.equal(mods.core.resolve(ws.operations, "packs json doc ../secret.json").ok, false);

  // Detail renders SSR json surface and inferred schema with drift warning.
  const detail = await openView(ws, "packs json doc events_2026.ndjson");
  assert.equal(detail.problem, undefined);
  const surface = detail.view?.blocks?.find((b) => b.kind === "surface" && b.mount === "json");
  assert.ok(surface && surface.kind === "surface");
  const ssr = String(renderSurface(surface, mods.core, composed.surfaces));
  assert.ok(ssr.includes('data-surface-ssr="true"') && ssr.includes('data-tok="key"'));
  assert.ok(detail.view?.blocks?.some((b) => b.kind === "table" && b.title === "Inferred schema"));

  // Document past listing cap still opens by name and strips bidi/C1 chars.
  const extra = await openView(ws, "packs json doc extra.json");
  assert.equal(extra.problem, undefined);
  const extraSurf = extra.view?.blocks?.find((b) => b.kind === "surface" && b.mount === "json");
  assert.ok(extraSurf && extraSurf.kind === "surface" && extraSurf.fallback.includes("a b c"));

  // Missing document returns clean not-found view.
  assert.equal((await openView(ws, "packs json doc missing.json")).view?.summary, "Document not found");

  // Throwing source logs via console.error and renders visible fallback on bare view.
  const failed = await openView(ws, "packs json doc boom.json");
  assert.equal(logged.mock.callCount(), 1);
  assert.equal(failed.problem, "The latest details couldn't be read.");
  assert.ok(failed.view?.blocks?.some((b) => b.kind === "properties" && b.title === "Not up to date"));
});

test("a document page says what it left out or couldn't read", async (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const logged = t.mock.method(console, "error", () => {});
  const docs: Record<string, string> = {
    "long.ndjson": Array.from({ length: 1600 }, (_, i) => `{"id":${i}}`).join("\n"),
    "bad-line.ndjson": '{"a":1}\n{oops\n{"a":2}',
    "broken.json": "[\n  1,\n  2\n  oops\n]",
    "huge.json": `["${"x".repeat(2 * 1024 * 1024)}"]`,
  };
  const source: JsonSource = { listDocs: async () => [], readDoc: async (name) => docs[name] };
  const ws = workspace("JSON Test", composePlugins([jsonPlugin({ wasm: mods.jsonWasm, source })]).packsFor({ now: Date.now() }), () => [
    { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
    { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
  ]);
  const open = async (name: string) => (await openView(ws, `packs json doc ${name}`)).view!;

  const long = await open("long.ndjson");
  assert.equal(long.summary, "NDJSON · 500+ records · 2 fields");
  assert.ok(long.blocks?.some((b) => b.kind === "surface" && b.title === "Payload, first 16000 characters"));
  const badLine = await open("bad-line.ndjson");
  assert.ok(badLine.blocks?.some((b) => b.kind === "metrics" && b.items.some((m) => m.label === "Unreadable lines" && m.value === "1")));
  assert.ok((await open("broken.json")).blocks?.some((b) => b.kind === "properties" && b.title === "Parse error"));
  assert.equal(logged.mock.callCount(), 0);
  assert.ok((await open("huge.json")).blocks?.some((b) => b.kind === "properties" && b.title === "Schema"));
  assert.equal(logged.mock.callCount(), 1);
});
