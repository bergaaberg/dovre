import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { commitsPack } from "../src/canary/host/commits.ts";
import { openView, workspace, type View } from "../src/canary/pack.ts";
import { composePlugins, createLogsEngine, createTableEngine, diffPlugin, logsPlugin } from "../src/canary/plugins.ts";
import { renderSurface } from "../src/canary/render-surface.ts";

const logsWasmPath = "dist/canary/logs.wasm";
const tableWasmPath = "dist/canary/table.wasm";
const diffWasmPath = "dist/canary/diff.wasm";
const SHA_1 = "a".repeat(40);
const home = (): View[] => [
  { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
  { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
];
const loadMod = (p: string) => new WebAssembly.Module(readFileSync(p));

test("logsPlugin classifies, folds stacks, clusters errors, handles >40 KiB, and renders safe SSR terminal", (t) => {
  if (!existsSync(logsWasmPath)) {
    t.skip("logs.wasm not built");
    return;
  }
  const mod = loadMod(logsWasmPath);
  const logsEngine = createLogsEngine(mod);
  const { surfaces } = composePlugins([logsPlugin(mod)]);
  const sample = [
    "INFO server ready",
    "WARN cache stale for tenant",
    "ERROR request 12345 failed at src/api.ts:42 <script>alert(1)</script>",
    "    at handle (src/server.ts:91)",
    "    at run (src/main.ts:10)",
    "ERROR request 67890 failed at src/api.ts:42",
    "INFO ok\twith\ttabs",
  ].join("\n");
  const parsed = logsEngine.analyzeLogs(sample);
  assert.equal(parsed.totalLines, 7);
  assert.equal(parsed.errors, 2);
  assert.equal(parsed.warns, 1);
  assert.equal(parsed.infos, 2);
  assert.equal(parsed.uniqueErrors, 2);
  assert.equal(parsed.entries[2].frames, 2);
  assert.equal(parsed.entries[2].location, "src/api.ts:42");
  assert.equal(parsed.entries[6].text, "INFO ok\twith\ttabs");

  const ssr = String(renderSurface({ kind: "surface", id: "t-1", mount: "terminal", fallback: sample }, undefined, surfaces));
  assert.match(ssr, /data-surface-ssr="true"/);
  assert.match(ssr, /class="cx-log-stat"/);
  assert.match(ssr, /class="cx-log-clusters"/);
  assert.match(ssr, /class="cx-log-loc">src\/api\.ts:42/);
  assert.doesNotMatch(ssr, /<script>alert\(1\)<\/script>/);
  assert.match(ssr, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(ssr, /\sstyle="/i);

  const hugeLogs = Array.from({ length: 500 }, (_, i) => `INFO line ${i} ${"l".repeat(80)}`).join("\n");
  assert.ok(hugeLogs.length > 40_000);
  const bigRes = logsEngine.analyzeLogs(hugeLogs, 50);
  assert.equal(bigRes.totalLines, 500);
  assert.equal(bigRes.entries.length, 50);
});

test("table plugin filters, sorts numerically, quotes RFC 4180 CSV, and blocks formula injection", (t) => {
  if (!existsSync(tableWasmPath)) {
    t.skip("table.wasm not built");
    return;
  }
  const tableEngine = createTableEngine(loadMod(tableWasmPath));
  const headers = ["name", "amount", "rate", "status", "note"];
  const rows = [
    ["Alpha", "$90", "2.1%", "active", "=SUM(A1)"],
    ["Beta", "$1,200", "12.5%", "active", "-42"],
    ["Gamma", "$350", "5.0%", "paused", 'hello, "world"'],
  ];

  const sorted = tableEngine.queryTable(headers, rows, { sortCol: "amount", dir: "desc", emitCsv: true, safeCsv: true });
  assert.deepEqual(sorted.indices, [1, 2, 0]);
  assert.equal(
    sorted.csv,
    [
      "name,amount,rate,status,note",
      'Beta,"$1,200",12.5%,active,-42',
      'Gamma,$350,5.0%,paused,"hello, ""world"""',
      "Alpha,$90,2.1%,active,'=SUM(A1)",
    ].join("\n"),
  );

  const byRate = tableEngine.queryTable(headers, rows, { sortCol: "rate", dir: "desc", filterCol: "status", filterVal: "active" });
  assert.equal(byRate.totalRows, 3);
  assert.equal(byRate.matchedRows, 2);
  assert.deepEqual(byRate.indices, [1, 0]);

  const fuzzy = tableEngine.queryTable(headers, rows, { query: "gamam" });
  assert.deepEqual(fuzzy.indices, [2]);
});

test("commitsPack loadView loads on-demand commit diffs and degrades cleanly on error", async (t) => {
  if (!existsSync(diffWasmPath)) {
    t.skip("diff.wasm not built");
    return;
  }
  const { surfaces } = composePlugins([diffPlugin(loadMod(diffWasmPath))]);
  const log = [SHA_1, "1700000000", "Fix menu overflow", ""].join("\0");
  let requestedSha = "";
  const pack = commitsPack(log, "owner/app", async (sha) => {
    requestedSha = sha;
    return [
      "diff --git a/src/menu.ts b/src/menu.ts",
      "--- a/src/menu.ts",
      "+++ b/src/menu.ts",
      "@@ -1,1 +1,1 @@",
      "-const gap = old_gap;",
      "+const gap = new_gap;",
    ].join("\n");
  });
  const views = workspace("C", [pack], home);
  const opened = await openView(views, `packs commits show ${SHA_1.slice(0, 12)}`);
  assert.equal(requestedSha, SHA_1);
  const diffBlock = opened.view?.blocks?.find((b) => b.kind === "surface" && b.mount === "diff");
  assert.ok(diffBlock && diffBlock.kind === "surface");
  const ssr = String(renderSurface(diffBlock, undefined, surfaces));
  assert.match(ssr, /<mark class="cx-diff-mark">new_gap<\/mark>/);

  const failingPack = commitsPack(log, "owner/app", async () => { throw new Error("boom"); });
  const failViews = workspace("C", [failingPack], home);
  const failOpened = await openView(failViews, `packs commits show ${SHA_1.slice(0, 12)}`);
  assert.ok(failOpened.view);
  assert.equal(failOpened.problem, "The latest details couldn't be read.");
});
