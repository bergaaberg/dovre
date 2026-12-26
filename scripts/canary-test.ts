/** Rust is optional for the main repo. Exercise both targets explicitly for canary changes. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { checkout } from "../src/canary/checkout.ts";
import { catalog } from "../src/canary/model.ts";
import { type OperationSpec, serializeOperations } from "../src/canary/operations.ts";
import { viewFor, workspace, type CanaryPack } from "../src/canary/pack.ts";
import { resolver } from "../src/canary/resolve.ts";

const native = "dist/canary/resolve";
execFileSync("rustup", ["run", "stable", "rustc", "--edition", "2021", "src/canary/resolve.rs", "-o", native]);
const engine = resolver(new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm")));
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
const smallPack: CanaryPack = { id: "big", name: "Big", icon: "tasks", about: "", entries: [entry] };
const bigPack: CanaryPack = { ...smallPack, entries: Array.from({ length: 500 }, (_, i) => ({ ...entry, id: String(i) })) };
const build = (p: CanaryPack) => workspace("Scale", [p], () => [
  { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
  { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
]);
assert.equal(serializeOperations(build(bigPack).operations), serializeOperations(build(smallPack).operations));
assert.ok(!table.includes("FJ-82"), "record IDs never appear in operation table");

console.log(`${commands.length} catalog commands, typed args, 1C write refusal, and completions matched on native Rust and Wasm`);
