/** Generate a local workerd test module with a precompiled Wasm import. No listening socket. */
import { build } from "esbuild";
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

await build({
  stdin: {
    contents: `
      import wasm from "./resolve.wasm";
      import tasksWasm from "./tasks.wasm";
      import { canaryWorker, createHostedCanaryWorker } from "./src/canary/worker.ts";
      import { hostedAccessAuth } from "./src/canary/auth.ts";
      import { skribbCanaryPack } from "./src/canary/skribb.ts";
      import { workspace } from "./src/canary/pack.ts";
      import { resolver } from "./src/canary/resolve.ts";
      import { renderSurface } from "./src/canary/render-surface.ts";
      import { createSurfaceRegistry } from "./src/canary/surface-registry.ts";
      import { createTasksEngine } from "./src/canary/tasks.ts";
      const app = canaryWorker(wasm, "fixture");
      const engine = resolver(wasm);
      const tasksEngine = createTasksEngine(tasksWasm);
      const closed = canaryWorker(wasm, hostedAccessAuth(undefined));
      const hosted = canaryWorker(wasm, hostedAccessAuth(async (req) => {
        const user = req.headers.get("x-test-user");
        if (user === "svc") return { service: "bridge-1", machine: true };
        return user ? { email: user } : undefined;
      }));
      export default {
        async test() {
          for (const path of ["/", "/api/view?q=dovre+packs+tasks+show+FJ-82", "/api/view?q=packs+tasks+list+--limit+1", "/?q=packs&mode=terminal"]) {
            const res = await app.fetch(new Request("http://localhost" + path, { headers: { cookie: "dovre_canary=fixture" } }));
            const body = await res.text();
            if (path.includes("limit") && JSON.parse(body).sections.flatMap(s => s.rows).length !== 1) throw Error(path);
            if (res.status !== 200 || !body.includes(path.startsWith("/api") ? "Check the mobile menu" : "Dovre canary")) throw Error(path);
          }
          const comp = await app.fetch(new Request("http://localhost/api/complete?q=packs+tasks+list+--l", { headers: { cookie: "dovre_canary=fixture" } }));
          if (comp.status !== 200 || !(await comp.json()).completions.includes("packs tasks list --limit ")) throw Error("complete");
          const bad = await app.fetch(new Request("http://localhost/api/view?q=packs+tasks+list+--limit+0", { headers: { cookie: "dovre_canary=fixture" } }));
          if (bad.status !== 400 || (await bad.json()).code !== "invalid_arg") throw Error("bad limit");
          const srch = await app.fetch(new Request("http://localhost/api/search?q=moblie+menu", { headers: { cookie: "dovre_canary=fixture" } }));
          const srchBody = await srch.json();
          if (srch.status !== 200 || !srchBody.hits?.some((h) => h.title.includes("mobile menu"))) throw Error("search");
          const ranked = engine.rank([
            { id: "a", kind: "failed_checks", priority: 10, timestamp: 100 },
            { id: "b", kind: "blocked_agent", priority: 5, timestamp: 50 },
          ], { group: "attention" });
          if (ranked[0]?.index !== 1) throw Error("rank");
          const diff = engine.parseDiff("--- a/f.ts\\n+++ b/f.ts\\n@@ -1,1 +1,2 @@\\n a\\n+b\\n");
          if (diff.totalAdded !== 1 || diff.files[0]?.path !== "f.ts") throw Error("diff");
          const md = engine.parseMarkdown("## Hello\\n- [x] Done [docs](https://example.com) [x](javascript:alert(1))");
          if (md.blocks.length !== 2 || JSON.stringify(md).includes("javascript:")) throw Error("markdown");
          const ssrHtml = String(renderSurface({ kind: "surface", id: "md-1", mount: "markdown", fallback: "## Hello\\n- [x] Done" }, engine));
          if (!ssrHtml.includes('data-surface-ssr="true"') || !ssrHtml.includes("cx-md-check")) throw Error("ssr markdown");
          const ssrDiff = String(renderSurface({ kind: "surface", id: "d-1", mount: "diff", fallback: "--- a/f.ts\\n+++ b/f.ts\\n@@ -1,1 +1,1 @@\\n-const x = foo_old;\\n+const x = foo_new;\\n" }, engine));
          if (!ssrDiff.includes('class="cx-diff-mark"')) throw Error("ssr diff mark");
          const tq = tasksEngine.queryTasks([
            { id: 1, kind: "task", status: "next", priority: "low", private: false, createdBy: "", updatedAt: 1 },
            { id: 2, kind: "bug", status: "next", priority: "urgent", private: false, createdBy: "", updatedAt: 2 },
          ], { viewer: "", sort: "priority" });
          if (tq.counts.open !== 2 || tq.rows[0]?.index !== 1) throw Error("tasks query");
          const reg = createSurfaceRegistry({ parquet: (b) => "<div data-surface-ssr=\\"true\\">" + b.id + "</div>" });
          if (!String(reg.render({ kind: "surface", id: "pq-1", mount: "parquet", fallback: "PAR1" })).includes("pq-1")) throw Error("surface registry");
          const logs = engine.analyzeLogs("INFO ok\\nERROR boom at src/a.ts:9\\n    at fn (src/b.ts:2)");
          if (logs.errors !== 1 || logs.topErrors.length !== 1) throw Error("logs");
          const ssrTerm = String(renderSurface({ kind: "surface", id: "term-1", mount: "terminal", fallback: "INFO ok\\nERROR boom at src/a.ts:9" }, engine));
          if (!ssrTerm.includes('data-surface-ssr="true"') || !ssrTerm.includes("cx-log-line")) throw Error("ssr terminal");
          const tbl = engine.queryTable(["name", "amt"], [["a", "$90"], ["b", "$1,200"]], { sortCol: "amt", dir: "desc", emitCsv: true });
          if (tbl.indices[0] !== 1 || !tbl.csv?.includes('"$1,200"')) throw Error("table");
          if ((await closed.fetch(new Request("https://canary.example.com/"))).status !== 404) throw Error("closed");
          if ((await hosted.fetch(new Request("https://canary.example.com/"))).status !== 404) throw Error("hosted missing");
          if ((await hosted.fetch(new Request("https://canary.example.com/", { headers: { "x-test-user": "svc" } }))).status !== 404) throw Error("hosted svc");
          if ((await hosted.fetch(new Request("https://canary.example.com/", { headers: { "x-test-user": "alice@example.com" } }))).status !== 200) throw Error("hosted user");
          const skribbLocal = skribbCanaryPack({ runtime: "local", envelope: { state: "offline", reason: "no binding" } });
          if (skribbLocal.execution !== "hosted-only") throw Error("skribb local");
          const skribbHosted = skribbCanaryPack({
            runtime: "hosted",
            envelope: {
              state: "ok",
              fetchedAt: 0,
              data: {
                generatedAt: "2026-12-27T00:00:00Z",
                reports: Object.fromEntries(["oversikt", "helse", "skribenter", "inntekt", "vekst", "domener"].map((n) => [n, { error: "not in this test" }])),
              },
            },
          });
          const ws = workspace("Skribb", [skribbHosted], () => [
            { command: "now", title: "Now", summary: "Now", layout: "overview", sections: [] },
            { command: "today", title: "Today", summary: "Today", layout: "overview", sections: [] },
          ]);
          if (!ws.has("packs skribb")) throw Error("skribb hosted");
          const hostedWorker = createHostedCanaryWorker({ wasm });
          if ((await hostedWorker.fetch(new Request("https://canary.example.com/"), {})).status !== 404) throw Error("hosted worker closed");
          const tick = await hostedWorker.scheduled({}, {});
          if (!tick.refreshed || tick.notified !== 0) throw Error("hosted worker scheduled");
        }
      };
    `,
    resolveDir: process.cwd(),
  },
  external: ["./resolve.wasm", "./tasks.wasm", "node:*"],
  bundle: true, format: "esm", platform: "neutral", conditions: ["worker", "import"],
  outfile: "dist/canary/test.mjs",
});
writeFileSync("dist/canary/test.capnp", `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "canary", worker = (
  modules = [(name = "test.mjs", esModule = embed "test.mjs"), (name = "resolve.wasm", wasm = embed "resolve.wasm"), (name = "tasks.wasm", wasm = embed "tasks.wasm")],
  compatibilityDate = "2026-01-01", compatibilityFlags = ["nodejs_compat"]
))]);`);
execFileSync(process.env.WORKERD ?? "workerd", ["test", "dist/canary/test.capnp"], { stdio: "inherit" });
