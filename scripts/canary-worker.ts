/** Generate a local workerd test module with a precompiled Wasm import. No listening socket. */
import { build } from "esbuild";
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

await build({
  stdin: {
    contents: `
      import wasm from "./resolve.wasm";
      import { canaryWorker, createHostedCanaryWorker } from "./src/canary/worker.ts";
      import { hostedAccessAuth } from "./src/canary/auth.ts";
      import { skribbCanaryPack } from "./src/canary/skribb.ts";
      import { workspace } from "./src/canary/pack.ts";
      const app = canaryWorker(wasm, "fixture");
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
                generatedAt: "2026-12-27T00:00:00Z", requests24h: 10, errorRatePct: 0, checksFailing: 0, checksTotal: 1,
                mrrNok: 1000, mrrDeltaPct: 5, startups: [], jobs: [], accounts: [],
                requestTrend: { labels: ["d1"], values: [10] },
                revenueMonths: { labels: ["dec"], values: [1000] },
                signups: { labels: ["dec"], activeWriters: [1], domainOnly: [0], trials: [0] },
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
  external: ["./resolve.wasm", "node:*"],
  bundle: true, format: "esm", platform: "neutral", conditions: ["worker", "import"],
  outfile: "dist/canary/test.mjs",
});
writeFileSync("dist/canary/test.capnp", `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "canary", worker = (
  modules = [(name = "test.mjs", esModule = embed "test.mjs"), (name = "resolve.wasm", wasm = embed "resolve.wasm")],
  compatibilityDate = "2026-01-01", compatibilityFlags = ["nodejs_compat"]
))]);`);
execFileSync(process.env.WORKERD ?? "workerd", ["test", "dist/canary/test.capnp"], { stdio: "inherit" });
