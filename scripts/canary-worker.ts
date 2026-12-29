/** Generate a local workerd test module with core + all 8 standalone Wasm plugins. */
import { build } from "esbuild";
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

await build({
  stdin: {
    contents: `
      import wasm from "./resolve.wasm";
      import markdownWasm from "./markdown.wasm";
      import diffWasm from "./diff.wasm";
      import logsWasm from "./logs.wasm";
      import tableWasm from "./table.wasm";
      import dbWasm from "./db.wasm";
      import parquetWasm from "./parquet.wasm";
      import jsonWasm from "./json.wasm";
      import tasksWasm from "./tasks.wasm";
      import { createWorker, createHostedWorker } from "./src/canary/worker.ts";
      import { definePack, source } from "./src/canary/sdk.ts";
      import { hostedAccessAuth } from "./src/canary/auth.ts";
      import { workspace } from "./src/canary/pack.ts";
      import { resolver } from "./src/canary/resolve.ts";
      import { renderSurface } from "./src/canary/render-surface.ts";
      import { createSurfaceRegistry } from "./src/canary/surface-registry.ts";
      import { composePlugins, createDbEngine, createJsonEngine, createMarkdownEngine, createParquetEngine, createTableEngine, defaultSurfacePlugins } from "./src/canary/plugins.ts";
      import { buildParquetFixture } from "./test/parquet-fixture.ts";
      import { createTasksEngine } from "./src/canary/tasks.ts";
      const app = createWorker(wasm, "fixture");
      const engine = resolver(wasm);
      const tasksEngine = createTasksEngine(tasksWasm);
      const tableEngine = createTableEngine(tableWasm);
      const dbEngine = createDbEngine(dbWasm);
      const parquetEngine = createParquetEngine(parquetWasm);
      const jsonEngine = createJsonEngine(jsonWasm);
      const markdownEngine = createMarkdownEngine(markdownWasm);
      const plugins = defaultSurfacePlugins({ markdown: markdownWasm, diff: diffWasm, logs: logsWasm, db: dbWasm, parquet: parquetWasm, json: jsonWasm });
      const surfaces = composePlugins(plugins).surfaces;
      const closed = createWorker(wasm, hostedAccessAuth(undefined));
      const hosted = createWorker(wasm, hostedAccessAuth(async (req) => {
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
          const ssrMd = String(renderSurface({ kind: "surface", id: "md-1", mount: "markdown", fallback: "## Hello\\n- [x] Done" }, engine, surfaces));
          if (!ssrMd.includes('data-surface-ssr="true"') || !ssrMd.includes("cx-md-check")) throw Error("ssr markdown");
          const ssrDiff = String(renderSurface({ kind: "surface", id: "d-1", mount: "diff", fallback: "--- a/f.ts\\n+++ b/f.ts\\n@@ -1,1 +1,1 @@\\n-const x = foo_old;\\n+const x = foo_new;\\n" }, engine, surfaces));
          if (!ssrDiff.includes('class="cx-diff-mark"')) throw Error("ssr diff mark");
          const ssrTerm = String(renderSurface({ kind: "surface", id: "term-1", mount: "terminal", fallback: "INFO ok\\nERROR boom at src/a.ts:9" }, engine, surfaces));
          if (!ssrTerm.includes('data-surface-ssr="true"') || !ssrTerm.includes("cx-log-line")) throw Error("ssr terminal");
          const tq = tasksEngine.queryTasks([
            { id: 1, kind: "task", status: "next", priority: "low", private: false, createdBy: "", updatedAt: 1 },
            { id: 2, kind: "bug", status: "next", priority: "urgent", private: false, createdBy: "", updatedAt: 2 },
          ], { viewer: "", sort: "priority" });
          if (tq.counts.open !== 2 || tq.rows[0]?.index !== 1) throw Error("tasks query");
          const tbl = tableEngine.queryTable(["name", "amt"], [["a", "$90"], ["b", "$1,200"]], { sortCol: "amt", dir: "desc", emitCsv: true });
          if (tbl.indices[0] !== 1 || !tbl.csv?.includes('"$1,200"')) throw Error("table");
          const guardedOk = dbEngine.guardSql("SELECT * FROM tasks");
          if (!guardedOk.ok || guardedOk.sql !== "SELECT * FROM tasks LIMIT 100") throw Error("db guard ok");
          const guardedBad = dbEngine.guardSql("SELECT 1; DROP TABLE tasks");
          if (guardedBad.ok) throw Error("db guard bad");
          const ssrSql = String(renderSurface({ kind: "surface", id: "sql-1", mount: "sql", fallback: "SELECT id, title FROM tasks WHERE status = 'open'" }, engine, surfaces));
          if (!ssrSql.includes('data-surface-ssr="true"') || !ssrSql.includes('data-tok="kw"')) throw Error("ssr sql");
          const plan = dbEngine.analyzePlan([{ id: 1, parent: 0, detail: "SCAN tasks" }, { id: 2, parent: 1, detail: "SEARCH events USING INDEX idx_task" }]);
          if (plan.scans !== 1 || plan.indexes !== 1) throw Error("db plan");
          const compSql = dbEngine.completeSql("SELECT t.ti FROM tasks AS t", 11, {
            tables: [{ name: "tasks", kind: "table" }],
            columns: [{ table: "tasks", name: "title", type: "TEXT" }],
          });
          if (compSql.context !== "qualified" || compSql.items[0]?.label !== "title") throw Error("db complete");
          const pqBytes = buildParquetFixture();
          const pqInsp = parquetEngine.inspectBytes(pqBytes);
          if (!pqInsp.ok || pqInsp.meta.numRows !== 3 || pqInsp.meta.leafColumns !== 3) throw Error("parquet inspect");
          const pqSamp = parquetEngine.sampleBytes(pqBytes, 10);
          if (!pqSamp.ok || pqSamp.rows[1]?.[1] !== "NULL") throw Error("parquet sample");
          const ssrPq = String(renderSurface({ kind: "surface", id: "pq-live", mount: "parquet", fallback: pqInsp.raw }, engine, surfaces));
          if (!ssrPq.includes('data-surface-ssr="true"') || !ssrPq.includes("cx-pq-schema")) throw Error("ssr parquet");
          const jSch = jsonEngine.inferSchema('{"a":1}\\n{"a":"two"}');
          if (!jSch.ok || jSch.format !== "ndjson" || jSch.mixedFields !== 1) throw Error("json schema");
          const jQry = jsonEngine.queryJson("$.a", '{"a":1}\\n{"a":"two"}');
          if (!jQry.ok || jQry.matches.length !== 2) throw Error("json query");
          const ssrJson = String(renderSurface({ kind: "surface", id: "json-1", mount: "json", fallback: '{"ok":true,"n":42}' }, engine, surfaces));
          if (!ssrJson.includes('data-surface-ssr="true"') || !ssrJson.includes('data-tok="key"')) throw Error("ssr json");
          const fmtSql = dbEngine.formatSql("select a, b from tasks where id = 1");
          if (!fmtSql.ok || !fmtSql.sql.startsWith("SELECT\\n  a,\\n  b\\nFROM tasks")) throw Error("db format");
          const fmtJson = jsonEngine.formatJson('{"a":1,"b":2}', "pretty");
          if (!fmtJson.ok || !fmtJson.text.includes('\\n  "a": 1')) throw Error("json format");
          const fmtMd = markdownEngine.formatMarkdown("##Hi\\n* one");
          if (!fmtMd.ok || !fmtMd.text.includes("## Hi") || !fmtMd.text.includes("- one")) throw Error("markdown format");
          const reg = createSurfaceRegistry({ parquet: (b) => "<div data-surface-ssr=\\"true\\">" + b.id + "</div>" });
          if (!String(reg.render({ kind: "surface", id: "pq-1", mount: "parquet", fallback: "PAR1" })).includes("pq-1")) throw Error("surface registry");
          if ((await closed.fetch(new Request("https://canary.example.com/"))).status !== 404) throw Error("closed");
          if ((await hosted.fetch(new Request("https://canary.example.com/"))).status !== 404) throw Error("hosted missing");
          if ((await hosted.fetch(new Request("https://canary.example.com/", { headers: { "x-test-user": "svc" } }))).status !== 404) throw Error("hosted svc");
          if ((await hosted.fetch(new Request("https://canary.example.com/", { headers: { "x-test-user": "alice@example.com" } }))).status !== 200) throw Error("hosted user");
          let reads = 0;
          const shop = () => ({ id: "shop", refresh: async () => { reads++; }, pack: () => ({ id: "shop", name: "Shop", icon: "chart", about: "A shop.", entries: [] }) });
          const shelf = definePack({ id: "shelf", name: "Shelf", icon: "pen", about: "Books.", sources: { books: source({ load: async () => ["<b>Dune</b>"] }) },
            show: ({ sources, viewer, ui }) => ({ summary: viewer + " has " + (sources.books.data ?? []).length, entries: (sources.books.data ?? []).map((title) => ui.record({ id: "B-1", title, group: "All" })) }) });
          const broken = definePack({ id: "broken", name: "Broken", icon: "pen", about: "Breaks.", show: () => { throw new Error("private words"); } });
          const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
          const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k", alg: "RS256", use: "sig" };
          const hostedWorker = createHostedWorker({ wasm, tasksWasm, plugins, packs: [shop, shelf, broken] });
          if ((await hostedWorker.fetch(new Request("https://canary.example.com/"), {})).status !== 404) throw Error("hosted worker closed");
          const tick = await hostedWorker.scheduled({}, {});
          if (!tick.refreshed || tick.notified !== 0 || reads !== 2) throw Error("hosted worker scheduled");
          const b64 = (data) => btoa(String.fromCharCode(...new Uint8Array(data))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
          const part = (value) => b64(new TextEncoder().encode(JSON.stringify(value)));
          const claims = part({ alg: "RS256", typ: "JWT", kid: "k" }) + "." + part({ iss: "https://team.cloudflareaccess.com", aud: "aud", exp: Math.floor(Date.now() / 1000) + 300, email: "alice@example.com" });
          const jwt = claims + "." + b64(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(claims)));
          const env = { CF_ACCESS_TEAM: "team", CF_ACCESS_AUD: "aud", ALLOWED_EMAILS: "alice@example.com", CANARY_REPOS: "o/app", REPO_OWNERS: "o" };
          // One of its own: a Worker copy keeps the settings it started with.
          const signedIn = createHostedWorker({ wasm, tasksWasm, plugins, packs: [shelf, broken], authOverrides: { fetchFn: async () => Response.json({ keys: [jwk] }) } });
          const open = async (q) => {
            const res = await signedIn.fetch(new Request("https://canary.example.com/?q=" + encodeURIComponent(q), { headers: { "cf-access-jwt-assertion": jwt } }), env);
            return res.status + " " + (await res.text());
          };
          const books = await open("packs shelf");
          if (!books.startsWith("200 ") || !books.includes("alice@example.com has 1") || !books.includes("Dune") || books.includes("<b>Dune")) throw Error("contract pack: " + books.slice(0, 300));
          const failed = await open("packs broken");
          if (!failed.startsWith("200 ") || failed.includes("private words")) throw Error("contract pack that throws: " + failed.slice(0, 300));
        }
      };
    `,
    resolveDir: process.cwd(),
  },
  external: ["./resolve.wasm", "./markdown.wasm", "./diff.wasm", "./logs.wasm", "./table.wasm", "./db.wasm", "./parquet.wasm", "./json.wasm", "./tasks.wasm", "node:*"],
  bundle: true, format: "esm", platform: "neutral", conditions: ["worker", "import"],
  outfile: "dist/canary/test.mjs",
});
writeFileSync("dist/canary/test.capnp", `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "canary", worker = (
  modules = [
    (name = "test.mjs", esModule = embed "test.mjs"),
    (name = "resolve.wasm", wasm = embed "resolve.wasm"),
    (name = "markdown.wasm", wasm = embed "markdown.wasm"),
    (name = "diff.wasm", wasm = embed "diff.wasm"),
    (name = "logs.wasm", wasm = embed "logs.wasm"),
    (name = "table.wasm", wasm = embed "table.wasm"),
    (name = "db.wasm", wasm = embed "db.wasm"),
    (name = "parquet.wasm", wasm = embed "parquet.wasm"),
    (name = "json.wasm", wasm = embed "json.wasm"),
    (name = "tasks.wasm", wasm = embed "tasks.wasm")
  ],
  compatibilityDate = "2026-01-01", compatibilityFlags = ["nodejs_compat"]
))]);`);
execFileSync(process.env.WORKERD ?? "workerd", ["test", "dist/canary/test.capnp"], { stdio: "inherit" });
