import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { serve } from "@hono/node-server";
import { viewFor } from "../src/canary/pack.ts";
import { checkout } from "../src/canary/checkout.ts";
import { catalog, plain } from "../src/canary/model.ts";
import { defaultSurfacePlugins } from "../src/canary/plugins.ts";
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
    entry: "src/canary/plugins/markdown.rs",
    out: "dist/canary/markdown.wasm",
    deps: ["src/canary/plugins/markdown.rs", "src/canary/wasm_abi.rs"],
  },
  {
    entry: "src/canary/plugins/diff.rs",
    out: "dist/canary/diff.wasm",
    deps: ["src/canary/plugins/diff.rs", "src/canary/plugins/diff_marks.rs", "src/canary/wasm_abi.rs"],
  },
  {
    entry: "src/canary/plugins/logs.rs",
    out: "dist/canary/logs.wasm",
    deps: ["src/canary/plugins/logs.rs", "src/canary/wasm_abi.rs"],
  },
  {
    entry: "src/canary/plugins/table.rs",
    out: "dist/canary/table.wasm",
    deps: ["src/canary/plugins/table.rs", "src/canary/resolve/fuzzy.rs", "src/canary/wasm_abi.rs"],
  },
  {
    entry: "src/canary/plugins/db.rs",
    out: "dist/canary/db.wasm",
    deps: ["src/canary/plugins/db.rs", "src/canary/wasm_abi.rs"],
  },
  {
    entry: "src/canary/plugins/parquet.rs",
    out: "dist/canary/parquet.wasm",
    deps: ["src/canary/plugins/parquet.rs", "src/canary/wasm_abi.rs"],
  },
  {
    entry: "src/canary/plugins/json.rs",
    out: "dist/canary/json.wasm",
    deps: ["src/canary/plugins/json.rs", "src/canary/wasm_abi.rs"],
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

const loadMod = (p: string) => existsSync(p) ? new WebAssembly.Module(readFileSync(p)) : undefined;
if (mode !== "build") {
  const resolve = resolver(new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm")));
  const tasksMod = loadMod("dist/canary/tasks.wasm");
  const tasksEngine = tasksMod ? createTasksEngine(tasksMod) : undefined;
  const dbMod = loadMod("dist/canary/db.wasm");
  const tableMod = loadMod("dist/canary/table.wasm");
  const parquetMod = loadMod("dist/canary/parquet.wasm");
  const plugins = defaultSurfacePlugins({
    markdown: loadMod("dist/canary/markdown.wasm"),
    diff: loadMod("dist/canary/diff.wasm"),
    logs: loadMod("dist/canary/logs.wasm"),
    db: dbMod,
    parquet: parquetMod,
    json: loadMod("dist/canary/json.wasm"),
  });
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
  const live = isLive
    ? await (await import("./canary-live.ts")).localLive(mode === "serve", resolve, tasksEngine, { dbWasm: dbMod, tableWasm: tableMod, parquetWasm: parquetMod })
    : undefined;
  const desk = useRex ? await (await import("./canary-rex.ts")).localRex(log, mode === "serve") : undefined;
  const views = live?.host.current() ?? desk?.current() ?? (local ? checkout(log) : catalog());
  if (mode === "serve") {
    const token = randomUUID();
    const port = Number(process.env.CANARY_PORT) || 4849;
    const app = createWorkspaceApp(resolve, token, views, desk, live?.act, live?.host, undefined, undefined, plugins);
    serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, ({ port: bound }) => {
      console.log("Dovre · " + views.label + "\nhttp://127.0.0.1:" + bound + "/login?tk=" + token);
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
