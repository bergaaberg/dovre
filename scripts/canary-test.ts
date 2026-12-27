/** Rust is optional for the main repo. Exercise both targets explicitly for canary changes. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { checkout } from "../src/canary/checkout.ts";
import { catalog } from "../src/canary/model.ts";
import { type OperationSpec, serializeOperations } from "../src/canary/operations.ts";
import { viewFor, workspace, type Pack } from "../src/canary/pack.ts";
import {
  encodeRankPayload,
  encodeSearchPayload,
  parseRankOutput,
  parseSearchOutput,
} from "../src/canary/resolve-codec.ts";
import {
  bytesToBase64,
  createDbEngine,
  createDiffEngine,
  createJsonEngine,
  createLogsEngine,
  createMarkdownEngine,
  createParquetEngine,
  createTableEngine,
  encodeDiffPayload,
  encodeJsonFormatPayload,
  encodeJsonHighlightPayload,
  encodeJsonQueryPayload,
  encodeJsonSchemaPayload,
  encodeLogsPayload,
  encodeMarkdownFormatPayload,
  encodeMarkdownPayload,
  encodeParquetInspectPayload,
  encodeParquetSamplePayload,
  encodeSqlCompletePayload,
  encodeSqlFormatPayload,
  encodeSqlGuardPayload,
  encodeSqlHighlightPayload,
  encodeSqlPlanPayload,
  encodeTablePayload,
  parseDiffOutput,
  parseJsonFormatOutput,
  parseJsonHighlightOutput,
  parseJsonQueryOutput,
  parseJsonSchemaOutput,
  parseLogsOutput,
  parseMarkdownFormatOutput,
  parseMarkdownOutput,
  parseParquetInspectOutput,
  parseParquetSampleOutput,
  parseSqlCompleteOutput,
  parseSqlFormatOutput,
  parseSqlGuardOutput,
  parseSqlHighlightOutput,
  parseSqlPlanOutput,
  parseTableOutput,
} from "../src/canary/plugins.ts";
import { buildParquetFixture } from "../test/parquet-fixture.ts";
import { createTasksEngine, encodeTasksPayload, parseTasksOutput } from "../src/canary/tasks/engine.ts";
import { resolver } from "../src/canary/resolve.ts";

const native = "dist/canary/resolve";
const nativeTest = "dist/canary/resolve-test";
const compileAndTest = (src: string, name: string) => {
  const bin = `dist/canary/${name}`;
  const tbin = `dist/canary/${name}-test`;
  execFileSync("rustup", ["run", "stable", "rustc", "--edition", "2021", "--test", src, "-o", tbin], { stdio: "inherit" });
  execFileSync(tbin, [], { stdio: "inherit" });
  execFileSync("rustup", ["run", "stable", "rustc", "--edition", "2021", src, "-o", bin]);
  return bin;
};
execFileSync("rustup", ["run", "stable", "rustc", "--edition", "2021", "--test", "src/canary/resolve.rs", "-o", nativeTest], { stdio: "inherit" });
execFileSync(nativeTest, [], { stdio: "inherit" });
execFileSync("rustup", ["run", "stable", "rustc", "--edition", "2021", "src/canary/resolve.rs", "-o", native]);
const markdownNative = compileAndTest("src/canary/plugins/markdown.rs", "markdown-plugin");
const diffNative = compileAndTest("src/canary/plugins/diff.rs", "diff-plugin");
const logsNative = compileAndTest("src/canary/plugins/logs.rs", "logs-plugin");
const tableNative = compileAndTest("src/canary/plugins/table.rs", "table-plugin");
const dbNative = compileAndTest("src/canary/plugins/db.rs", "db-plugin");
const parquetNative = compileAndTest("src/canary/plugins/parquet.rs", "parquet-plugin");
const jsonNative = compileAndTest("src/canary/plugins/json.rs", "json-plugin");
const tasksNative = compileAndTest("src/canary/tasks/engine.rs", "tasks-engine");

const loadMod = (p: string) => new WebAssembly.Module(readFileSync(p));
const engine = resolver(loadMod("dist/canary/resolve.wasm"));
const markdownEngine = createMarkdownEngine(loadMod("dist/canary/markdown.wasm"));
const diffEngine = createDiffEngine(loadMod("dist/canary/diff.wasm"));
const logsEngine = createLogsEngine(loadMod("dist/canary/logs.wasm"));
const tableEngine = createTableEngine(loadMod("dist/canary/table.wasm"));
const dbEngine = createDbEngine(loadMod("dist/canary/db.wasm"));
const parquetEngine = createParquetEngine(loadMod("dist/canary/parquet.wasm"));
const jsonEngine = createJsonEngine(loadMod("dist/canary/json.wasm"));
const tasksEngine = createTasksEngine(loadMod("dist/canary/tasks.wasm"));
const demo = catalog();
const local = checkout(["a".repeat(40), "12345", "Commit", ""].join("\0"));

// Combine unique operations by command.
const opsByCmd = new Map<string, OperationSpec>();
for (const op of [...demo.operations, ...local.operations]) {
  if (!opsByCmd.has(op.command)) opsByCmd.set(op.command, op);
}
const ops = [...opsByCmd.values()];
const commands = [...new Set([...demo.keys(), ...local.keys()])];
const table = serializeOperations(ops);

function runNative(mode: "RESOLVE" | "COMPLETE", input: string, customOps = ops): string {
  const payload = `${mode}\n${input}\n${serializeOperations(customOps)}`;
  return execFileSync(native, { input: payload, encoding: "utf8" });
}

function checkResolve(input: string, expected?: string, expectedCode?: string) {
  const nativeOut = runNative("RESOLVE", input);
  const wasmRes = engine.resolve(ops, input);
  if (expected !== undefined) {
    assert.ok(nativeOut.startsWith("OK\t"), `native expected OK for "${input}", got: ${nativeOut}`);
    assert.equal(nativeOut.split("\t")[2], expected, `native canonical mismatch for "${input}"`);
    assert.equal(wasmRes.ok, true, `wasm expected OK for "${input}"`);
    if (wasmRes.ok) assert.equal(wasmRes.command, expected, `wasm canonical mismatch for "${input}"`);
  } else {
    assert.ok(nativeOut.startsWith("ERR\t"), `native expected ERR for "${input}", got: ${nativeOut}`);
    assert.equal(wasmRes.ok, false, `wasm expected ERR for "${input}"`);
    if (expectedCode && !wasmRes.ok) {
      assert.equal(nativeOut.split("\t")[1], expectedCode, `native code mismatch for "${input}"`);
      assert.equal(wasmRes.code, expectedCode, `wasm code mismatch for "${input}"`);
    }
  }
}

for (const cmd of commands) {
  checkResolve(cmd, cmd);
  checkResolve("dovre " + cmd, cmd);
}
checkResolve("  dovre   packs  tasks ", "packs tasks");
checkResolve("packs tasks list", "packs tasks list");
checkResolve(" dovre packs tasks list --limit\t3  ", "packs tasks list --limit 3");
checkResolve("packs commits list --limit 100", "packs commits list --limit 100");
checkResolve("packs tasks show absent", "packs tasks show absent");
const absent = engine.resolve(ops, "packs tasks show absent");
assert.equal(absent.ok && viewFor(demo, absent.command), undefined);

for (const value of ["0", "01", "101", "-1", "+1", "256", "1.5", "2 --limit 3", "", "1;"]) {
  checkResolve("packs tasks list --limit " + value, undefined, "invalid_arg");
}
checkResolve("packs tasks list --limit 5 --limit 2", undefined, "invalid_arg");
checkResolve("packs tasks list --bogus 1", undefined, "invalid_arg");
for (const input of ["packs other", "packs unknown list", "now ; echo", "help | cat"]) {
  checkResolve(input, undefined, "invalid_arg");
}
for (const input of ["packs tasks show", "packs tasks show ../id", "packs tasks show FJ-82 foo"]) {
  checkResolve(input, undefined, "invalid_arg");
}
checkResolve("", undefined, "empty");
checkResolve("dovre", undefined, "empty");
checkResolve("now\npacks", undefined, "multiline");
checkResolve("now\r", undefined, "multiline");
checkResolve("x".repeat(257), undefined, "too_long");

// 1C write ops and enum flags: exact native/Wasm parity.
const writeOps: OperationSpec[] = [
  ...ops,
  {
    id: "tasks.filter",
    command: "packs tasks filter",
    title: "Filter tasks",
    summary: "Filter tasks by status",
    pack: "tasks",
    params: [
      { name: "status", kind: "enum", flag: "--status", optional: true, values: ["open", "done"], help: "Status" },
      { name: "limit", kind: "int", flag: "--limit", optional: true, min: 1, max: 50, help: "Max" },
    ],
  },
  {
    id: "tasks.close",
    command: "packs tasks close",
    title: "Close task",
    summary: "Requires confirmation",
    pack: "tasks",
    mutates: true,
    params: [{ name: "id", kind: "id", help: "Task ID" }],
  },
];
const writeRes = engine.resolve(writeOps, "packs tasks close FJ-82");
assert.equal(writeRes.ok, false);
if (!writeRes.ok) assert.equal(writeRes.code, "write_requires_confirm");
assert.ok(runNative("RESOLVE", "packs tasks close FJ-82", writeOps).startsWith("ERR\twrite_requires_confirm\t"));

// Flag reordering normalizes to schema order.
const reordered = engine.resolve(writeOps, "packs tasks filter --limit 5 --status open");
assert.equal(reordered.ok, true);
if (reordered.ok) {
  assert.equal(reordered.command, "packs tasks filter --status open --limit 5");
  assert.deepEqual(reordered.args, { limit: "5", status: "open" });
}
assert.ok(runNative("RESOLVE", "packs tasks filter --limit 5 --status open", writeOps).startsWith("OK\t"));

// Completion parity (native vs Wasm).
function checkComplete(prefix: string, customOps = ops) {
  const nativeHits = runNative("COMPLETE", prefix, customOps)
    .split("\n")
    .filter((l) => l.startsWith("C\t"))
    .map((l) => l.slice(2));
  const wasmHits = engine.complete(customOps, prefix);
  assert.deepEqual(wasmHits, nativeHits, `completion mismatch for "${prefix}"`);
  return wasmHits;
}
assert.ok(checkComplete("packs commits list --l").includes("packs commits list --limit "));
assert.ok(checkComplete("packs tasks").includes("packs tasks list"));
assert.ok(checkComplete("dovre packs tasks list --l").includes("packs tasks list --limit "));
assert.ok(checkComplete("packs tasks filter --status ", writeOps).includes("packs tasks filter --status open"));
assert.ok(checkComplete("packs tasks filter --status ", writeOps).includes("packs tasks filter --status done"));
const afterStatus = checkComplete("packs tasks filter --status open ", writeOps);
assert.ok(afterStatus.includes("packs tasks filter --status open --limit "));
assert.ok(!afterStatus.some((h) => h.endsWith("--status ")));
assert.ok(!checkComplete("packs tasks c", writeOps).includes("packs tasks close "), "write ops excluded from completion");

// Large record set does not embed record IDs in the Wasm operation schema.
const entry = { id: "1", title: "Item", note: "", group: "All", detail: "" };
const smallPack: Pack = { id: "big", name: "Big", icon: "tasks", about: "", entries: [entry] };
const bigPack: Pack = { ...smallPack, entries: Array.from({ length: 500 }, (_, i) => ({ ...entry, id: String(i) })) };
const build = (p: Pack) => workspace("Scale", [p], () => [
  { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
  { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
]);
assert.equal(serializeOperations(build(bigPack).operations), serializeOperations(build(smallPack).operations));
assert.ok(!table.includes("FJ-82"), "record IDs never appear in operation table");

// RESOLVE typo suggestion parity.
const typoNative = runNative("RESOLVE", "paks tasks");
const typoWasm = engine.resolve(ops, "paks tasks");
assert.equal(typoWasm.ok, false);
if (!typoWasm.ok) {
  assert.equal(typoWasm.code, "unknown_command");
  assert.match(typoWasm.message, /Did you mean `packs tasks`\?/);
  assert.equal(typoNative.trim(), `ERR\t${typoWasm.code}\t${typoWasm.message}`);
}
const toadyWasm = engine.resolve(ops, "toady");
assert.equal(toadyWasm.ok, false);
if (!toadyWasm.ok) {
  assert.equal(toadyWasm.code, "unknown_command");
  assert.match(toadyWasm.message, /Did you mean `today`\?/);
}
const noiseNative = runNative("RESOLVE", "zzzzzzzz");
const noiseWasm = engine.resolve(ops, "zzzzzzzz");
assert.equal(noiseWasm.ok, false);
if (!noiseWasm.ok) {
  assert.doesNotMatch(noiseWasm.message, /Did you mean/);
  assert.equal(noiseNative.trim(), `ERR\t${noiseWasm.code}\t${noiseWasm.message}`);
}

// SEARCH parity (native vs Wasm).
const docs = [
  {
    pack: "tasks",
    layout: "detail",
    command: "packs tasks show FJ-82",
    title: "Check the mobile menu",
    summary: "Overflow bug on small phones",
    snippets: ["Check mobile menu layout with æøå text", "x".repeat(220)],
  },
  {
    pack: "agents",
    layout: "list",
    command: "packs agents",
    title: "Agents",
    summary: "Running sessions",
    snippets: ["Menu idle"],
  },
];
for (const [q, limit] of [["moblie menu", 10], ["mobile menu", 1], ["æøå", 5]] as const) {
  const payload = encodeSearchPayload(docs, q, limit);
  const nativeOut = execFileSync(native, { input: payload, encoding: "utf8" });
  const wasmHits = engine.search(docs, q, limit);
  assert.deepEqual(wasmHits, parseSearchOutput(nativeOut), `SEARCH mismatch for "${q}"`);
  assert.ok(wasmHits.length > 0 && wasmHits[0].index === 0, `expected doc 0 first for "${q}"`);
}

// RANK parity (native vs Wasm).
const rankItems = [
  { id: "ci-1", kind: "failed_checks", priority: 50, timestamp: 100 },
  { id: "secret", kind: "blocked_agent", priority: 1, timestamp: 999, viewer: "bob@example.com" },
  { id: "dup-old", kind: "blocked_agent", priority: 20, timestamp: 150, dedupeKey: "dup-1", viewer: "alice@example.com" },
  { id: "dup-new", kind: "blocked_agent", priority: 5, timestamp: 120, dedupeKey: "dup-1", viewer: "alice@example.com" },
  { id: "act-1", kind: "active_work", priority: 1, timestamp: 500 },
];
for (const opts of [
  { group: "attention" as const, viewer: "alice@example.com", allowedKinds: ["blocked_agent", "failed_checks"] },
  { group: "agenda" as const, viewer: "alice@example.com" },
  { group: "activity" as const, viewer: "bob@example.com" },
]) {
  const payload = encodeRankPayload(rankItems, opts);
  const nativeOut = execFileSync(native, { input: payload, encoding: "utf8" });
  const wasmRanked = engine.rank(rankItems, opts);
  assert.deepEqual(wasmRanked, parseRankOutput(nativeOut), `RANK mismatch for ${opts.group}`);
}

// Core resolve.wasm intentionally excludes extracted plugin modes.
for (const mode of ["MARKDOWN\n", "DIFF\n", "LOGS\n", "TABLE\n", "TASKS\n", "GUARD\n", "HIGHLIGHT\n", "PLAN\n", "INSPECT\n", "SAMPLE\n", "SCHEMA\n", "QUERY\n", "FORMAT\n"]) {
  assert.equal(execFileSync(native, { input: mode, encoding: "utf8" }), "ERR\tunknown_command\tUnknown engine mode.", mode);
}

// DIFF plugin parity (native vs Wasm).
const sampleDiff = [
  "diff --git a/src/a.ts b/src/a.ts",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1,2 +1,3 @@",
  " const a = 1;",
  "-const b = 2;",
  "+\tconst b = 3;",
  "+const c = 4;",
  "diff --git a/img.png b/img.png",
  "Binary files a/img.png and b/img.png differ",
].join("\n");
const diffPayload = encodeDiffPayload(sampleDiff, 3);
const diffNativeOut = execFileSync(diffNative, { input: diffPayload, encoding: "utf8" });
const diffWasm = diffEngine.parseDiff(sampleDiff, 3);
assert.deepEqual(diffWasm, parseDiffOutput(diffNativeOut), "DIFF parity mismatch");
assert.equal(diffWasm.files.length, 2);
assert.equal(diffWasm.totalAdded, 2);
assert.equal(diffWasm.totalRemoved, 1);
assert.equal(diffWasm.truncated, true);
assert.equal(diffWasm.files[1].binary, true);

// MARKDOWN plugin parity (native vs Wasm).
const sampleMd = [
  "## Spec",
  "",
  "> Important **note** with *emphasis*",
  "",
  "- [x] Ship `wasm`",
  "- [ ] Open [docs](https://example.com) and [bad](javascript:alert(1))",
  "",
  "```ts",
  "\tconst x = 1;",
  "```",
].join("\n");
const mdNativeOut = execFileSync(markdownNative, { input: encodeMarkdownPayload(sampleMd), encoding: "utf8" });
const mdWasm = markdownEngine.parseMarkdown(sampleMd);
assert.deepEqual(mdWasm, parseMarkdownOutput(mdNativeOut), "MARKDOWN parity mismatch");
assert.equal(mdWasm.blocks.length, 4);
if (mdWasm.blocks[3].kind === "code") assert.equal(mdWasm.blocks[3].lines[0], "\tconst x = 1;");
assert.ok(!JSON.stringify(mdWasm).includes("javascript:"));

// Word-level diff mark parity (native vs Wasm).
const markedDiff = [
  "--- a/a.ts",
  "+++ b/a.ts",
  "@@ -1,1 +1,1 @@",
  '-const label = "🚀 foo_old";',
  '+const label = "🚀 foo_new";',
].join("\n");
const markedNative = execFileSync(diffNative, { input: encodeDiffPayload(markedDiff, 20), encoding: "utf8" });
const markedWasm = diffEngine.parseDiff(markedDiff, 20);
assert.deepEqual(markedWasm, parseDiffOutput(markedNative), "DIFF word marks parity mismatch");
const delMarked = markedWasm.lines.find((l) => l.kind === "del");
const addMarked = markedWasm.lines.find((l) => l.kind === "add");
assert.ok(delMarked && delMarked.markStart === 18 && delMarked.markEnd === 25);
assert.ok(addMarked && addMarked.markStart === 18 && addMarked.markEnd === 25);

// Standalone tasks.wasm plugin parity (native vs Wasm).
const taskRows = [
  { id: 1, kind: "task", status: "next", priority: "normal", due: "2027-01-10", private: false, createdBy: "alice@example.com", updatedAt: 100 },
  { id: 2, kind: "bug", status: "doing", priority: "low", due: "2027-01-05", private: false, createdBy: "alice@example.com", updatedAt: 200 },
  { id: 3, kind: "task", status: "next", priority: "urgent", due: null, private: true, createdBy: "bob@example.com", updatedAt: 300 },
  { id: 4, kind: "task", status: "next", priority: "high", due: null, private: true, createdBy: "alice@example.com", updatedAt: 150, runStatus: "handed-off" },
  { id: 5, kind: "task", status: "done", priority: "urgent", due: null, private: false, createdBy: "alice@example.com", updatedAt: 500 },
];
for (const opts of [
  { viewer: "alice@example.com", sort: "priority" },
  { viewer: "alice@example.com", sort: "due", limit: 2 },
  { viewer: "alice@example.com", sort: "stage" },
  { viewer: "bob@example.com", sort: "updated", includeClosed: true },
]) {
  const tNative = execFileSync(tasksNative, { input: encodeTasksPayload(taskRows, opts), encoding: "utf8" });
  const tWasm = tasksEngine.queryTasks(taskRows, opts);
  assert.deepEqual(tWasm, parseTasksOutput(tNative), `TASKS parity mismatch for ${opts.sort}`);
}

// LOGS plugin parity (native vs Wasm).
const sampleLogs = [
  "INFO boot complete",
  "WARN cache stale",
  "ERROR request 11111 failed at src/api.ts:42",
  "    at handle (src/server.ts:91)",
  "ERROR request 22222 failed at src/api.ts:42",
].join("\n");
const logsNativeOut = execFileSync(logsNative, { input: encodeLogsPayload(sampleLogs, 20), encoding: "utf8" });
const logsWasm = logsEngine.analyzeLogs(sampleLogs, 20);
assert.deepEqual(logsWasm, parseLogsOutput(logsNativeOut), "LOGS parity mismatch");
assert.equal(logsWasm.errors, 2);
assert.equal(logsWasm.uniqueErrors, 1);

// TABLE plugin parity (native vs Wasm).
const tblHeaders = ["name", "amount", "share", "note"];
const tblRows = [
  ["Alpha", "$90", "2.1%", "=SUM(A1)"],
  ["Beta", "$1,200", "12.5%", "-42"],
  ["Gamma", "$350", "5.0%", 'hello, "world"'],
];
const tblOpts = { sortCol: "amount", dir: "desc" as const, emitCsv: true, safeCsv: true };
const tblNativeOut = execFileSync(tableNative, { input: encodeTablePayload(tblHeaders, tblRows, tblOpts), encoding: "utf8" });
const tblWasm = tableEngine.queryTable(tblHeaders, tblRows, tblOpts);
assert.deepEqual(tblWasm, parseTableOutput(tblNativeOut), "TABLE parity mismatch");
assert.deepEqual(tblWasm.indices, [1, 2, 0]);
assert.ok(tblWasm.csv?.includes("'=SUM(A1)"));

// DB plugin parity (native vs Wasm).
for (const [sql, max] of [
  ["SELECT id, title FROM tasks WHERE status = 'open';", 25],
  ["SELECT 1; DROP TABLE tasks", 10],
  ["PRAGMA table_info(tasks)", 10],
] as const) {
  const gNative = execFileSync(dbNative, { input: encodeSqlGuardPayload(sql, max), encoding: "utf8" });
  assert.deepEqual(dbEngine.guardSql(sql, max), parseSqlGuardOutput(gNative), `GUARD parity mismatch for "${sql}"`);
}
const hlSql = "SELECT id, 'ok' FROM tasks -- note\nWHERE n = 42";
const hlNative = execFileSync(dbNative, { input: encodeSqlHighlightPayload(hlSql), encoding: "utf8" });
assert.deepEqual(dbEngine.highlightSql(hlSql), parseSqlHighlightOutput(hlNative), "HIGHLIGHT parity mismatch");
const planSteps = [
  { id: 2, parent: 0, detail: "SCAN items" },
  { id: 5, parent: 2, detail: "SEARCH events USING INDEX idx_item (item_id=?)" },
  { id: 9, parent: 0, detail: "USE TEMP B-TREE FOR ORDER BY" },
];
const planNative = execFileSync(dbNative, { input: encodeSqlPlanPayload(planSteps), encoding: "utf8" });
assert.deepEqual(dbEngine.analyzePlan(planSteps), parseSqlPlanOutput(planNative), "PLAN parity mismatch");
const sqlSchema = {
  tables: [
    { name: "tasks", kind: "table" as const },
    { name: "events", kind: "table" as const },
    { name: "active_tasks", kind: "view" as const },
  ],
  columns: [
    { table: "tasks", name: "id", type: "INTEGER" },
    { table: "tasks", name: "title", type: "TEXT" },
    { table: "events", name: "item_id", type: "INTEGER" },
  ],
};
for (const [sql, cur] of [
  ["", 0],
  ["SELECT * FROM ta", 16],
  ["SELECT t.ti FROM tasks AS t", 11],
  ["SELECT '🚀' AS e, t.id FROM tasks t", "SELECT '🚀' AS e, t.id".length],
  ["SELECT * FROM tasks WHERE title = '", 35],
] as const) {
  const cNative = execFileSync(dbNative, { input: encodeSqlCompletePayload(sql, cur, sqlSchema), encoding: "utf8" });
  assert.deepEqual(dbEngine.completeSql(sql, cur, sqlSchema), parseSqlCompleteOutput(cNative), `COMPLETE parity mismatch for "${sql}"`);
}

// PARQUET plugin parity (native vs Wasm).
const pqB64 = bytesToBase64(buildParquetFixture());
const pqInspNative = execFileSync(parquetNative, { input: encodeParquetInspectPayload(pqB64), encoding: "utf8" });
assert.deepEqual(parquetEngine.inspectBase64(pqB64), parseParquetInspectOutput(pqInspNative), "PARQUET INSPECT parity mismatch");
const pqSampNative = execFileSync(parquetNative, { input: encodeParquetSamplePayload(pqB64, 10), encoding: "utf8" });
assert.deepEqual(parquetEngine.sampleBase64(pqB64, 10), parseParquetSampleOutput(pqSampNative), "PARQUET SAMPLE parity mismatch");

// JSON plugin parity (native vs Wasm).
const sampleNdjson = '{"user":{"email":"a@b.co"},"price":10,"items":[{"name":"one"}]}\n{"user":{"email":null},"price":"free","items":[{"name":"two"}]}';
const jHlNative = execFileSync(jsonNative, { input: encodeJsonHighlightPayload(sampleNdjson), encoding: "utf8" });
assert.deepEqual(jsonEngine.highlightJson(sampleNdjson), parseJsonHighlightOutput(jHlNative), "JSON HIGHLIGHT parity mismatch");
const jSchNative = execFileSync(jsonNative, { input: encodeJsonSchemaPayload(sampleNdjson), encoding: "utf8" });
assert.deepEqual(jsonEngine.inferSchema(sampleNdjson), parseJsonSchemaOutput(jSchNative), "JSON SCHEMA parity mismatch");
const jQryNative = execFileSync(jsonNative, { input: encodeJsonQueryPayload("$.items[].name", sampleNdjson), encoding: "utf8" });
assert.deepEqual(jsonEngine.queryJson("$.items[].name", sampleNdjson), parseJsonQueryOutput(jQryNative), "JSON QUERY parity mismatch");

// FORMAT parity (native vs Wasm across db, json, markdown).
const fmtSqlRaw = "select t.id, t.order, count(*) as n from tasks t left join events e on e.task_id = t.id where t.status = 'open' and t.age between 1 and 10 group by t.id order by n desc limit 25;";
const fmtSqlNative = execFileSync(dbNative, { input: encodeSqlFormatPayload(fmtSqlRaw), encoding: "utf8" });
assert.deepEqual(dbEngine.formatSql(fmtSqlRaw), parseSqlFormatOutput(fmtSqlNative), "DB FORMAT parity mismatch");
for (const [doc, style] of [
  ['{"a":1,"b":[2,3],"empty":{}}', "pretty" as const],
  ['{"a":1,"b":[2,3],"empty":{}}', "compact" as const],
  [sampleNdjson, "pretty" as const],
  [sampleNdjson, "compact" as const],
] as const) {
  const fmtJsonNative = execFileSync(jsonNative, { input: encodeJsonFormatPayload(doc, style), encoding: "utf8" });
  assert.deepEqual(jsonEngine.formatJson(doc, style), parseJsonFormatOutput(fmtJsonNative), `JSON FORMAT (${style}) parity mismatch`);
}
const fmtMdRaw = "##Title\nIntro   \n* a\n+ [X] b\n```rs\n  fn x() {}\n```\nDone";
const fmtMdNative = execFileSync(markdownNative, { input: encodeMarkdownFormatPayload(fmtMdRaw), encoding: "utf8" });
assert.deepEqual(markdownEngine.formatMarkdown(fmtMdRaw), parseMarkdownFormatOutput(fmtMdNative), "MARKDOWN FORMAT parity mismatch");

console.log(`${commands.length} catalog commands + microkernel + 8 standalone Rust/Wasm plugins matched on native Rust and Wasm`);
