/** Rust is optional for the main repo. Exercise both targets explicitly for canary changes. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { viewFor } from "../src/canary/pack.ts";
import { checkout } from "../src/canary/checkout.ts";
import { catalog } from "../src/canary/model.ts";
import { resolver } from "../src/canary/resolve.ts";

const native = "dist/canary/resolve";
execFileSync("rustup", ["run", "stable", "rustc", "--edition", "2021", "src/canary/resolve.rs", "-o", native]);
const resolve = resolver(new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm")));
const demo = catalog();
const local = checkout(["a".repeat(40), "12345", "Commit", ""].join("\0"));
const routes = [...new Set([...demo.routes, ...local.routes])];
const commands = [...new Set([...demo.keys(), ...local.keys()])];
function check(input: string, expected?: string) {
  const index = Number(execFileSync(native, { input: [input, ...routes].join("\n") }));
  const schema = expected?.replace(/ show .+$/, " show <id>").replace(/ --limit .+$/, " --limit <limit>");
  assert.equal(routes[index - 1], schema, input);
  assert.equal(resolve(routes, input), expected, input);
}
for (const cmd of commands) {
  check(cmd, cmd);
  check("dovre " + cmd, cmd);
}
check("  dovre   packs  tasks ", "packs tasks");
check("packs tasks list", "packs tasks list");
check(" dovre packs tasks list --limit\t3  ", "packs tasks list --limit 3");
check("packs commits list --limit 100", "packs commits list --limit 100");
check("packs tasks show absent", "packs tasks show absent");
assert.equal(viewFor(demo, resolve(routes, "packs tasks show absent")!), undefined);
for (const value of ["0", "01", "101", "-1", "+1", "256", "1.5", "2 --limit 3", "", "1;"]) {
  check("packs tasks list --limit " + value);
}
for (const input of ["", "dovre", "packs other", "packs tasks show", "packs tasks show ../id",
  "packs tasks show FJ-82 foo", "packs unknown list", "now ; echo", "help | cat"]) check(input);
for (const input of ["now\npacks", "now\r", "x".repeat(257)]) assert.equal(resolve(routes, input), undefined);
console.log(commands.length + " catalog commands and parameterized routes matched on native Rust and Wasm, invalid input rejected");
