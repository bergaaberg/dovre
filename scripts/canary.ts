import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { serve } from "@hono/node-server";
import { catalog, plain } from "../src/canary/model.ts";
import { resolver } from "../src/canary/resolve.ts";
import { createCanary } from "../src/canary/app.ts";

const [mode, ...args] = process.argv.slice(2);
const wasm = "dist/canary/resolve.wasm";
if (mode === "build" || !existsSync(wasm)) {
  mkdirSync("dist/canary", { recursive: true });
  execFileSync("rustup", ["run", "stable", "rustc", "--edition", "2021", "--target", "wasm32-unknown-unknown",
    "--crate-type", "cdylib", "-C", "opt-level=z", "-C", "panic=abort", "-C", "strip=symbols",
    "src/canary/resolve.rs", "-o", wasm], { stdio: "inherit" });
}
if (mode !== "build") {
  const resolve = resolver(new WebAssembly.Module(readFileSync(wasm)));
  if (mode === "serve") {
    const token = randomUUID();
    const app = createCanary(resolve, token);
    serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 4849 }, ({ port }) => {
      console.log("Dovre canary · fictional data only\nhttp://127.0.0.1:" + port + "/login?tk=" + token);
    });
  } else {
    const views = catalog();
    const input = args.filter(x => x !== "--json").join(" ") || "now";
    const command = resolve([...views.keys()], input);
    if (!command) {
      console.error("Unknown command. Try pnpm canary:cli help");
      process.exitCode = 2;
    } else {
      const view = views.get(command)!;
      console.log(args.includes("--json") ? JSON.stringify(view) : plain(view));
    }
  }
}
