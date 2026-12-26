/** Rust is optional for the main repo. Exercise both targets explicitly for canary changes. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { checkout } from "../src/canary/checkout.ts";
import { catalog } from "../src/canary/model.ts";
import { resolver } from "../src/canary/resolve.ts";

const native = "dist/canary/resolve";
execFileSync("rustup", ["run", "stable", "rustc", "--edition", "2021", "src/canary/resolve.rs", "-o", native]);
const resolve = resolver(new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm")));
const commands = [...new Set([...catalog().keys(), ...checkout(["a".repeat(40), "12345", "Commit", ""].join("\0")).keys()])];
function check(input: string, expected?: string) {
  const index = Number(execFileSync(native, { input: [input, ...commands].join("\n") }));
  assert.equal(commands[index - 1], expected, input);
  assert.equal(resolve(commands, input), expected, input);
}
for (const cmd of commands) {
  check(cmd, cmd);
  check("dovre " + cmd, cmd);
}
check("  dovre   packs  tasks ", "packs tasks");
for (const input of ["", "dovre", "packs other", "packs tasks show", "now ; echo", "help | cat"]) check(input);
for (const input of ["now\npacks", "now\r", "x".repeat(257)]) assert.equal(resolve(commands, input), undefined);
console.log(commands.length + " commands matched on native Rust and Wasm, invalid input rejected");
