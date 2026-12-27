import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { openView, workspace } from "../src/canary/pack.ts";
import {
  bytesToBase64,
  composePlugins,
  createParquetEngine,
  defaultSurfacePlugins,
  parquetPlugin,
  type ParquetSource,
} from "../src/canary/plugins.ts";
import { renderSurface } from "../src/canary/render-surface.ts";
import { resolver } from "../src/canary/resolve.ts";
import { buildParquetFixture } from "./parquet-fixture.ts";

let cachedPqMods:
  | {
      parquetWasm: WebAssembly.Module;
      resolveWasm: WebAssembly.Module;
      parquetEngine: ReturnType<typeof createParquetEngine>;
      core: ReturnType<typeof resolver>;
    }
  | undefined;

function loadPqTestMods(t: TestContext) {
  if (!existsSync("dist/canary/parquet.wasm") || !existsSync("dist/canary/resolve.wasm")) {
    t.skip("dist/canary/*.wasm not built (run pnpm canary:build first)");
    return undefined;
  }
  if (!cachedPqMods) {
    const parquetWasm = new WebAssembly.Module(readFileSync("dist/canary/parquet.wasm"));
    const resolveWasm = new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm"));
    cachedPqMods = {
      parquetWasm,
      resolveWasm,
      parquetEngine: createParquetEngine(parquetWasm),
      core: resolver(resolveWasm),
    };
  }
  return cachedPqMods;
}

test("parquet.wasm stays lean and core resolve.wasm remains untouched", (t) => {
  if (!loadPqTestMods(t)) return;
  const pqSize = statSync("dist/canary/parquet.wasm").size;
  const resolveSize = statSync("dist/canary/resolve.wasm").size;
  assert.ok(pqSize < 75 * 1024, `expected parquet.wasm < 75 KiB, got ${pqSize} bytes`);
  assert.ok(resolveSize <= 110 * 1024, `expected resolve.wasm <= 110 KiB, got ${resolveSize} bytes`);
});

test("inspectBytes parses full files and tail-only footer slices, and rejects bad magic", (t) => {
  const mods = loadPqTestMods(t);
  if (!mods) return;
  const { parquetEngine } = mods;
  const bytes = buildParquetFixture();
  const full = parquetEngine.inspectBytes(bytes);
  assert.equal(full.ok, true);
  if (full.ok) {
    assert.equal(full.meta.version, 2);
    assert.equal(full.meta.numRows, 3);
    assert.equal(full.meta.rowGroups, 1);
    assert.equal(full.meta.leafColumns, 3);
    assert.equal(full.meta.fullFile, true);
    assert.equal(full.meta.createdBy, "dovre-parquet-test");
    assert.equal(full.columns.find((c) => c.name === "name")?.nullCount, 1);
    assert.deepEqual(full.kv, [{ key: "source", value: "dovre-fixture" }]);
  }

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const footerLen = dv.getUint32(bytes.byteLength - 8, true);
  const tail = bytes.subarray(bytes.byteLength - 8 - footerLen);
  const partial = parquetEngine.inspectBytes(tail);
  assert.equal(partial.ok, true);
  if (partial.ok) {
    assert.equal(partial.meta.fullFile, false);
    assert.equal(partial.meta.numRows, 3);
    assert.equal(partial.meta.createdBy, "dovre-parquet-test");
  }

  const badMagic = parquetEngine.inspectBytes(new TextEncoder().encode("NOT_PARQUET_1234"));
  assert.equal(badMagic.ok, false);
  if (!badMagic.ok) assert.equal(badMagic.code, "invalid_magic");

  const badB64 = parquetEngine.inspectBase64("!!!invalid!!!");
  assert.equal(badB64.ok, false);
  if (!badB64.ok) assert.equal(badB64.code, "invalid_base64");
});

test("sampleBytes decodes uncompressed PLAIN rows with NULLs and skips compressed columns", (t) => {
  const mods = loadPqTestMods(t);
  if (!mods) return;
  const { parquetEngine } = mods;
  const bytes = buildParquetFixture();
  const sample = parquetEngine.sampleBytes(bytes, 10);
  assert.deepEqual(sample, {
    ok: true,
    headers: ["id", "name", "ok"],
    skipped: [],
    rows: [
      ["10", "alpha", "true"],
      ["20", "NULL", "false"],
      ["30", "gamma", "true"],
    ],
  });

  const comp = buildParquetFixture({ compressedName: true });
  const compSample = parquetEngine.sampleBytes(comp, 10);
  assert.equal(compSample.ok, true);
  if (compSample.ok) {
    assert.deepEqual(compSample.skipped, [{ column: "name", reason: "SNAPPY" }]);
    assert.deepEqual(compSample.rows[0], ["10", "", "true"]);
  }
});

test("renderSurface renders custom parquet SSR surface and escapes hostile metadata", (t) => {
  const mods = loadPqTestMods(t);
  if (!mods) return;
  const { parquetWasm, parquetEngine, core } = mods;
  const hostile = buildParquetFixture({ kvValue: "<script>alert(1)</script>" });
  const insp = parquetEngine.inspectBytes(hostile);
  assert.equal(insp.ok, true);
  if (!insp.ok) return;

  const composed = composePlugins(defaultSurfacePlugins({ parquet: parquetWasm }));
  const html = String(
    renderSurface(
      {
        kind: "surface",
        id: "pq-meta",
        mount: "parquet",
        fallback: insp.raw,
        props: { full_file: true },
      },
      core,
      composed.surfaces,
    ),
  );
  assert.ok(html.includes('data-surface-ssr="true"'));
  assert.ok(html.includes('data-surface-mount="parquet"'));
  assert.ok(html.includes("cx-pq-schema"));
  assert.ok(html.includes("BYTE_ARRAY (UTF8)"));
  assert.ok(!html.includes("<script>"));

  const viaB64 = String(
    renderSurface(
      {
        kind: "surface",
        id: "pq-b64",
        mount: "parquet",
        fallback: `b64:${bytesToBase64(hostile)}`,
      },
      core,
      composed.surfaces,
    ),
  );
  assert.ok(viaB64.includes('data-surface-ssr="true"'));
  assert.ok(viaB64.includes("3 rows"));
});

test("parquetPlugin integrates with workspace, resolve.wasm, openView, and prevents path traversal", async (t) => {
  const mods = loadPqTestMods(t);
  if (!mods) return;
  const { parquetWasm, core } = mods;
  const fileBytes = buildParquetFixture();
  const files = new Map<string, Uint8Array>([["events_2026.parquet", fileBytes]]);
  const source: ParquetSource = {
    listFiles: async () => [{ name: "events_2026.parquet", bytes: fileBytes.byteLength, note: "Daily export" }],
    readFile: async (name) => files.get(name),
  };

  const composed = composePlugins([parquetPlugin({ wasm: parquetWasm, source })]);
  const ws = workspace("Parquet Test", composed.packsFor({ now: Date.now() }), () => [
    { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
    { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
  ]);

  const overview = await openView(ws, "packs parquet");
  assert.ok(overview.view?.blocks);
  const tbl = overview.view.blocks.find((b) => b.kind === "table");
  assert.ok(tbl && tbl.kind === "table");
  assert.ok(tbl.rows.some((r) => r.command === "packs parquet file events_2026.parquet"));

  const resolved = core.resolve(ws.operations, "packs parquet file events_2026.parquet");
  assert.equal(resolved.ok, true);
  if (resolved.ok) assert.equal(resolved.command, "packs parquet file events_2026.parquet");

  const detail = await openView(ws, "packs parquet file events_2026.parquet");
  assert.ok(detail.view?.blocks);
  const pqSurface = detail.view.blocks.find((b) => b.kind === "surface" && b.mount === "parquet");
  assert.ok(pqSurface && pqSurface.kind === "surface");
  const rendered = String(renderSurface(pqSurface, core, composed.surfaces));
  assert.ok(rendered.includes('data-surface-ssr="true"') && rendered.includes("cx-pq-schema"));
  assert.ok(detail.view.blocks.some((b) => b.kind === "table" && b.title === "Row groups"));
  assert.ok(detail.view.blocks.some((b) => b.kind === "table" && b.title === "Key-value metadata"));
  assert.ok(detail.view.blocks.some((b) => b.kind === "table" && b.title === "Sample rows"));

  const missing = await openView(ws, "packs parquet file unknown.parquet");
  assert.equal(missing.view?.summary, "File not found");

  const traversal = core.resolve(ws.operations, "packs parquet file ../secret.parquet");
  assert.equal(traversal.ok, false);
});

test("a footer length that would overflow on wasm32 is refused, not a crash", (t) => {
  const mods = loadPqTestMods(t);
  if (!mods) return;
  const { parquetEngine } = mods;
  const bytes = new Uint8Array(16);
  bytes.set([0x50, 0x41, 0x52, 0x31], 0);
  bytes.set([0xff, 0xff, 0xff, 0xff], 8);
  bytes.set([0x50, 0x41, 0x52, 0x31], 12);
  const res = parquetEngine.inspectBytes(bytes);
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.code, "invalid_footer");
});

test("crafted 64-bit varint string length and huge Thrift LIST count return corrupt_thrift without trapping", (t) => {
  const mods = loadPqTestMods(t);
  if (!mods) return;
  const { parquetEngine } = mods;

  const wrapFooter = (footer: number[]) => {
    const out = new Uint8Array(4 + footer.length + 8);
    out.set([0x50, 0x41, 0x52, 0x31], 0);
    out.set(footer, 4);
    new DataView(out.buffer).setUint32(4 + footer.length, footer.length, true);
    out.set([0x50, 0x41, 0x52, 0x31], 4 + footer.length + 4);
    return out;
  };

  // field 6 (created_by, binary=8), varint 0x1_0000_0000
  const badStr = parquetEngine.inspectBytes(wrapFooter([0x68, 0x80, 0x80, 0x80, 0x80, 0x10, 0x00]));
  assert.equal(badStr.ok, false);
  if (!badStr.ok) assert.equal(badStr.code, "corrupt_thrift");

  // field 2 (schema, list=9, len=15 + struct=12), varint 0x7fff_ffff
  const badList = parquetEngine.inspectBytes(wrapFooter([0x29, 0xfc, 0xff, 0xff, 0xff, 0xff, 0x07, 0x00]));
  assert.equal(badList.ok, false);
  if (!badList.ok) assert.equal(badList.code, "corrupt_thrift");
});
