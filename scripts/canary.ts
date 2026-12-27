import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { serve } from "@hono/node-server";
import { viewFor } from "../src/canary/pack.ts";
import { checkout } from "../src/canary/checkout.ts";
import { catalog, plain } from "../src/canary/model.ts";
import { resolver } from "../src/canary/resolve.ts";
import { createTasksEngine } from "../src/canary/tasks.ts";
import { createWorkspaceApp } from "../src/canary/app.ts";

const [mode, ...args] = process.argv.slice(2);
const wasmTargets = [
  {
    entry: "src/canary/resolve.rs",
    out: "dist/canary/resolve.wasm",
    deps: [
      "src/canary/resolve.rs",
      ...readdirSync("src/canary/resolve").filter(f => f.endsWith(".rs")).map(f => `src/canary/resolve/${f}`),
    ],
  },
  {
    entry: "src/canary/tasks/engine.rs",
    out: "dist/canary/tasks.wasm",
    deps: ["src/canary/tasks/engine.rs", "src/canary/wasm_abi.rs"],
  },
];

for (const target of wasmTargets) {
  const newest = Math.max(...target.deps.map(f => statSync(f).mtimeMs));
  if (mode === "build" || !existsSync(target.out) || newest > statSync(target.out).mtimeMs) {
    mkdirSync("dist/canary", { recursive: true });
    execFileSync("rustup", ["run", "stable", "rustc", "--edition", "2021", "--target", "wasm32-unknown-unknown",
      "--crate-type", "cdylib", "-C", "opt-level=z", "-C", "panic=abort", "-C", "strip=symbols",
      target.entry, "-o", target.out], { stdio: "inherit" });
  }
}

const wasm = "dist/canary/resolve.wasm";
const tasksWasm = "dist/canary/tasks.wasm";
if (mode !== "build") {
  const resolve = resolver(new WebAssembly.Module(readFileSync(wasm)));
  const tasksEngine = existsSync(tasksWasm)
    ? createTasksEngine(new WebAssembly.Module(readFileSync(tasksWasm)))
    : undefined;
  const isLive = args[0] === "--live";
  if (isLive) args.shift();
  const local = !isLive && args[0] === "--checkout";
  if (local) args.shift();
  const log = local ? execFileSync("git", [
    "--no-lazy-fetch", "log", "--no-show-signature", "--no-notes", "--no-patch", "-30", "-z",
    "--format=%H%x00%ct%x00%s", "HEAD",
  ], { encoding: "utf8", timeout: 5000 }) : "";
  const useRex = local && args[0] === "--rex";
  if (useRex) args.shift();
  const live = isLive ? await (await import("./canary-live.ts")).localLive(mode === "serve", resolve, tasksEngine) : undefined;
  const desk = useRex ? await (await import("./canary-rex.ts")).localRex(log, mode === "serve") : undefined;
  const views = live?.host.current() ?? desk?.current() ?? (local ? checkout(log) : catalog());
  if (mode === "serve") {
    const token = randomUUID();
    const port = Number(process.env.CANARY_PORT) || 4849;
    const app = createWorkspaceApp(resolve, token, views, desk, live?.act, live?.host);
    serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, ({ port: bound }) => {
      console.log("Dovre canary · " + views.label + "\nhttp://127.0.0.1:" + bound + "/login?tk=" + token);
    });
  } else {
    const input = args.filter(x => x !== "--json").join(" ") || "now";
    const resolved = resolve.resolve(views.operations, input);
    const view = resolved.ok ? viewFor(views, resolved.command) : undefined;
    if (!view) {
      console.error(resolved.ok ? "Unknown command or record. Try pnpm canary:cli help" : resolved.message);
      process.exitCode = 2;
    } else {
      console.log(args.includes("--json") ? JSON.stringify(view) : plain(view));
    }
    live?.close();
  }
}
