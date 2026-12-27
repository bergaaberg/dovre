import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { localLive } from "../scripts/canary-live.ts";
import { openDb } from "../src/db.ts";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { hostedAccessAuth } from "../src/canary/auth.ts";
import { createHostedWorker, type HostedBindings } from "../src/canary/hosted-worker.ts";
import { openView, viewFor, workspace } from "../src/canary/pack.ts";
import { composePlugins, createDbPluginBundle, createTableEngine, defaultSurfacePlugins, logsPlugin } from "../src/canary/plugins.ts";
import { resolver } from "../src/canary/resolve.ts";

/** The run a redirect points to. */
function runIdOf(location: string): string {
  const id = /packs db run (q-[0-9a-f-]+)/.exec(decodeURIComponent(location))?.[1];
  assert.ok(id, `expected a saved run in ${location}`);
  return id;
}

let cachedRunnerMods:
  | {
      core: ReturnType<typeof resolver>;
      dbWasm: WebAssembly.Module;
      tableWasm: WebAssembly.Module;
      logsWasm: WebAssembly.Module;
    }
  | undefined;

function loadRunnerTestMods(t: TestContext) {
  if (
    !existsSync("dist/canary/resolve.wasm") ||
    !existsSync("dist/canary/db.wasm") ||
    !existsSync("dist/canary/table.wasm") ||
    !existsSync("dist/canary/logs.wasm")
  ) {
    t.skip("dist/canary/*.wasm not built (run pnpm canary:build first)");
    return undefined;
  }
  if (!cachedRunnerMods) {
    cachedRunnerMods = {
      core: resolver(new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm"))),
      dbWasm: new WebAssembly.Module(readFileSync("dist/canary/db.wasm")),
      tableWasm: new WebAssembly.Module(readFileSync("dist/canary/table.wasm")),
      logsWasm: new WebAssembly.Module(readFileSync("dist/canary/logs.wasm")),
    };
  }
  return cachedRunnerMods;
}

function seedDb() {
  const { DB, raw } = openDb({ path: ":memory:" });
  raw.exec(`
    CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE item_events (id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL, note TEXT NOT NULL);
    CREATE INDEX idx_events_item ON item_events (item_id);
    INSERT INTO items (id, name) VALUES (1, 'alpha');
    INSERT INTO item_events (id, item_id, note) VALUES
      (1, 1, '<script>alert(1)</script>'),
      (2, 1, '=SUM(A1)');
  `);
  return { DB, raw };
}

function makeWorkspace(
  DB: ReturnType<typeof openDb>["DB"],
  mods: { dbWasm: WebAssembly.Module; tableWasm: WebAssembly.Module; logsWasm: WebAssembly.Module },
) {
  const bundle = createDbPluginBundle({ wasm: mods.dbWasm, db: DB, tableWasm: mods.tableWasm });
  const plugins = [bundle.plugin, logsPlugin(mods.logsWasm)];
  const composed = composePlugins(plugins);
  const ws = workspace("DB Runner Test", composed.packsFor({ now: Date.now() }), () => [
    { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
    { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
  ]);
  return { bundle, plugins, ws };
}

test("db runner UI: hosted viewer isolation, guarded POST /act, safe CSV, and error handling", async (t) => {
  const mods = loadRunnerTestMods(t);
  if (!mods) return;
  const { core } = mods;
  const { DB, raw } = seedDb();
  try {
    const { bundle, plugins, ws } = makeWorkspace(DB, mods);
    const auth = hostedAccessAuth(async (req) => {
      const user = req.headers.get("x-test-user");
      return user ? { email: user } : undefined;
    });
    const app = createWorkspaceApp(core, auth, ws, undefined, { handle: bundle.handleAction }, undefined, undefined, undefined, plugins);
    const origin = "https://canary.example.com";

    // Schema page renders tabs + Run SQL form.
    const schemaRes = await app.fetch(new Request(`${origin}/?q=packs+db`, { headers: { "x-test-user": "alice@example.com" } }));
    assert.equal(schemaRes.status, 200);
    const schemaHtml = await schemaRes.text();
    assert.ok(schemaHtml.includes("SQL Runner"));
    assert.ok(schemaHtml.includes('action="/act"'));
    assert.ok(schemaHtml.includes('name="field_sql"'));
    assert.ok(schemaHtml.includes('name="field_limit"'));
    assert.ok(schemaHtml.includes('name="field_csv"'));

    // Table page pre-fills SELECT * FROM "item_events" LIMIT 50.
    const tableRes = await app.fetch(new Request(`${origin}/?q=packs+db+table+item_events`, { headers: { "x-test-user": "alice@example.com" } }));
    assert.equal(tableRes.status, 200);
    const tableHtml = await tableRes.text();
    assert.ok(tableHtml.includes("SELECT * FROM &quot;item_events&quot; LIMIT 50"));

    // Run safe query as Alice with CSV enabled.
    const runPost = await app.fetch(new Request(`${origin}/act`, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/x-www-form-urlencoded",
        "x-test-user": "alice@example.com",
      },
      body: new URLSearchParams({
        command: "packs db query",
        actionId: "run-sql",
        op: "db.query",
        version: "readonly-v1",
        field_sql: "SELECT id, note FROM item_events ORDER BY id DESC",
        field_limit: "25",
        field_csv: "on",
      }).toString(),
    }));
    assert.equal(runPost.status, 303);
    const loc = runPost.headers.get("location") ?? "";
    assert.match(decodeURIComponent(loc), /packs db run q-[0-9a-f-]{13}$/);

    // Alice views saved run with SSR SQL highlight, plan, sanitized rows, and safe CSV.
    const aliceRun = await app.fetch(new Request(`${origin}${loc}`, { headers: { "x-test-user": "alice@example.com" } }));
    assert.equal(aliceRun.status, 200);
    const aliceHtml = await aliceRun.text();
    assert.ok(aliceHtml.includes('data-surface-ssr="true"'));
    assert.ok(aliceHtml.includes('data-tok="kw"'));
    assert.ok(aliceHtml.includes("EXPLAIN QUERY PLAN"));
    assert.ok(aliceHtml.includes("Safe CSV"));
    assert.ok(aliceHtml.includes("&#39;=SUM(A1)") || aliceHtml.includes("'=SUM(A1)"));
    assert.ok(!aliceHtml.includes("<script>alert(1)</script>"));

    // Bob cannot see Alice's saved run (strict viewer isolation).
    const bobRun = await app.fetch(new Request(`${origin}${loc}`, { headers: { "x-test-user": "bob@example.com" } }));
    assert.equal(bobRun.status, 200);
    const bobHtml = await bobRun.text();
    assert.ok(bobHtml.includes("Query run not found"));
    assert.ok(!bobHtml.includes("=SUM(A1)"));

    // Destructive query rejected by db.wasm guard before touching SQLite.
    for (const badSql of ["DELETE FROM item_events", "SELECT 1; DROP TABLE items"]) {
      const badPost = await app.fetch(new Request(`${origin}/act`, {
        method: "POST",
        headers: {
          origin,
          "content-type": "application/x-www-form-urlencoded",
          "x-test-user": "alice@example.com",
        },
        body: new URLSearchParams({
          command: "packs db query",
          actionId: "run-sql",
          op: "db.query",
          version: "readonly-v1",
          field_sql: badSql,
          field_limit: "25",
        }).toString(),
      }));
      assert.equal(badPost.status, 303);
      assert.ok((badPost.headers.get("location") ?? "").includes("act=err"));
    }
    const rowCount = await DB.prepare("SELECT COUNT(*) AS n FROM item_events").first<{ n: number }>();
    assert.equal(rowCount?.n, 2);

    // SQLite runtime error returns clean act=err redirect, never 500.
    const errPost = await app.fetch(new Request(`${origin}/act`, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/x-www-form-urlencoded",
        "x-test-user": "alice@example.com",
      },
      body: new URLSearchParams({
        command: "packs db query",
        actionId: "run-sql",
        op: "db.query",
        version: "readonly-v1",
        field_sql: "SELECT * FROM nonexistent_table",
        field_limit: "25",
      }).toString(),
    }));
    assert.equal(errPost.status, 303);
    const errLoc = errPost.headers.get("location") ?? "";
    assert.ok(errLoc.includes("act=err") && errLoc.includes("Query+error"));
  } finally {
    raw.close();
  }
});

test("db runner UI: works end-to-end in local token auth mode", async (t) => {
  const mods = loadRunnerTestMods(t);
  if (!mods) return;
  const { core } = mods;
  const { DB, raw } = seedDb();
  try {
    const { bundle, plugins, ws } = makeWorkspace(DB, mods);
    const app = createWorkspaceApp(core, "local-tok", ws, undefined, { handle: bundle.handleAction }, undefined, undefined, undefined, plugins);
    const post = await app.fetch(new Request("http://localhost/act", {
      method: "POST",
      headers: {
        origin: "http://localhost",
        cookie: "dovre_canary=local-tok",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        command: "packs db query",
        actionId: "run-sql",
        op: "db.query",
        version: "readonly-v1",
        field_sql: "SELECT name FROM items",
        field_limit: "25",
      }).toString(),
    }));
    assert.equal(post.status, 303);
    const loc = post.headers.get("location") ?? "";
    const runRes = await app.fetch(new Request(`http://localhost${loc}`, {
      headers: { cookie: "dovre_canary=local-tok" },
    }));
    assert.equal(runRes.status, 200);
    const runHtml = await runRes.text();
    assert.ok(runHtml.includes("alpha"));
    assert.ok(runHtml.includes('data-surface-ssr="true"'));
  } finally {
    raw.close();
  }
});

test("localLive connects dbPlugin and runs guarded SQL queries against its SQLite DB", async (t) => {
  const mods = loadRunnerTestMods(t);
  if (!mods) return;
  const { core, dbWasm, tableWasm, logsWasm } = mods;
  const live = await localLive(false, core, undefined, { dbWasm, tableWasm });
  try {
    const views = live.host.current();
    assert.ok(views.has("packs db"));
    assert.ok(viewFor(views, "packs db query"));
    const overview = await openView(views, "packs db");
    assert.ok(overview.view?.blocks?.some((b) => b.kind === "table" && b.title === "Schema objects"));

    const plugins = defaultSurfacePlugins({ db: dbWasm, logs: logsWasm });
    const app = createWorkspaceApp(core, "live-tok", views, undefined, live.act, live.host, undefined, undefined, plugins);
    const post = await app.fetch(new Request("http://localhost/act", {
      method: "POST",
      headers: {
        origin: "http://localhost",
        cookie: "dovre_canary=live-tok",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        command: "packs db query",
        actionId: "run-sql",
        op: "db.query",
        version: "readonly-v1",
        field_sql: "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
        field_limit: "25",
        field_csv: "on",
      }).toString(),
    }));
    assert.equal(post.status, 303);
    const loc = post.headers.get("location") ?? "";
    assert.match(decodeURIComponent(loc), /packs db run q-[0-9a-f-]{13}$/);
    const page = await (await app.fetch(new Request(`http://localhost${loc}`, {
      headers: { cookie: "dovre_canary=live-tok" },
    }))).text();
    assert.ok(page.includes('data-surface-ssr="true"'));
    assert.ok(page.includes("Safe CSV"));
  } finally {
    live.close();
  }
});

test("db.filter filters and numerically sorts saved runs via table.wasm with zero extra DB queries", async (t) => {
  const mods = loadRunnerTestMods(t);
  if (!mods) return;
  const { core, dbWasm, tableWasm, logsWasm } = mods;
  const { DB, raw } = openDb({ path: ":memory:" });
  try {
    raw.exec(`
      CREATE TABLE invoices (id INTEGER PRIMARY KEY, label TEXT NOT NULL, amount TEXT NOT NULL, note TEXT NOT NULL);
      INSERT INTO invoices (id, label, amount, note) VALUES
        (1, 'Alpha small', '$90', 'ok'),
        (2, 'Beta huge', '$1,200', '=SUM(A1)'),
        (3, 'Gamma mid', '$350', 'ok'),
        (4, 'Delta unrelated', '$5,000', 'skip');
    `);
    let prepareCount = 0;
    const countedDb = new Proxy(DB, {
      get(target, prop) {
        if (prop === "prepare") {
          return (sql: string) => {
            prepareCount += 1;
            return target.prepare(sql);
          };
        }
        const v = Reflect.get(target, prop);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    const { bundle, plugins, ws } = makeWorkspace(countedDb, { dbWasm, tableWasm, logsWasm });
    const auth = hostedAccessAuth(async (req) => {
      const user = req.headers.get("x-test-user");
      return user ? { email: user } : undefined;
    });
    const app = createWorkspaceApp(core, auth, ws, undefined, { handle: bundle.handleAction }, undefined, undefined, undefined, plugins);
    const origin = "https://canary.example.com";

    // Run initial query as Alice.
    const qPost = await app.fetch(new Request(`${origin}/act`, {
      method: "POST",
      headers: { origin, "content-type": "application/x-www-form-urlencoded", "x-test-user": "alice@example.com" },
      body: new URLSearchParams({
        command: "packs db query",
        actionId: "run-sql",
        op: "db.query",
        version: "readonly-v1",
        field_sql: "SELECT label, amount, note FROM invoices",
        field_limit: "50",
      }).toString(),
    }));
    assert.equal(qPost.status, 303);
    const qLoc = qPost.headers.get("location") ?? "";
    const runId = runIdOf(qLoc);
    const runHtml = await (await app.fetch(new Request(`${origin}${qLoc}`, { headers: { "x-test-user": "alice@example.com" } }))).text();
    assert.ok(runHtml.includes("Filter &amp; sort") || runHtml.includes("Filter & sort"));

    // Filter + numeric descending sort without touching DB again.
    const beforeFilter = prepareCount;
    const fPost = await app.fetch(new Request(`${origin}/act`, {
      method: "POST",
      headers: { origin, "content-type": "application/x-www-form-urlencoded", "x-test-user": "alice@example.com" },
      body: new URLSearchParams({
        command: `packs db run ${runId}`,
        actionId: "filter-sql",
        op: "db.filter",
        version: runId,
        field_query: "a",
        field_sort_col: "amount",
        field_dir: "desc",
        field_csv: "on",
      }).toString(),
    }));
    assert.equal(fPost.status, 303);
    assert.equal(prepareCount, beforeFilter, "db.filter must not execute any extra DB queries");
    const fLoc = fPost.headers.get("location") ?? "";
    assert.notEqual(runIdOf(fLoc), runId);

    const fHtml = await (await app.fetch(new Request(`${origin}${fLoc}`, { headers: { "x-test-user": "alice@example.com" } }))).text();
    const posDelta = fHtml.indexOf("Delta unrelated");
    const posBeta = fHtml.indexOf("Beta huge");
    const posGamma = fHtml.indexOf("Gamma mid");
    const posAlpha = fHtml.indexOf("Alpha small");
    assert.ok(posDelta > 0 && posBeta > posDelta && posGamma > posBeta && posAlpha > posGamma, "expected numeric descending order $5,000 > $1,200 > $350 > $90");
    assert.ok(fHtml.includes("Safe CSV"));
    assert.ok(fHtml.includes("&#39;=SUM(A1)") || fHtml.includes("'=SUM(A1)"));

    // Bob cannot filter Alice's saved run.
    const bobFilter = await app.fetch(new Request(`${origin}/act`, {
      method: "POST",
      headers: { origin, "content-type": "application/x-www-form-urlencoded", "x-test-user": "bob@example.com" },
      body: new URLSearchParams({
        command: `packs db run ${runId}`,
        actionId: "filter-sql",
        op: "db.filter",
        version: runId,
        field_query: "beta",
        field_sort_col: "amount",
        field_dir: "desc",
      }).toString(),
    }));
    assert.equal(bobFilter.status, 303);
    assert.ok((bobFilter.headers.get("location") ?? "").includes("act=err"));

    // Verify db.filter routes cleanly through createHostedWorker too.
    const b64url = (data: string | Uint8Array) => Buffer.from(data).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
    const pubJwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "df1", alg: "RS256", use: "sig" };
    const jwksFetch: typeof fetch = async () => new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    const hdr = b64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "df1" }));
    const bdy = b64url(JSON.stringify({ iss: "https://team.cloudflareaccess.com", aud: "aud-df", exp: Math.floor(Date.now() / 1000) + 300, email: "alice@example.com" }));
    const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${hdr}.${bdy}`)));
    const jwtHeaders = { "cf-access-jwt-assertion": `${hdr}.${bdy}.${b64url(sig)}` };
    const env: HostedBindings = { DB, CF_ACCESS_TEAM: "team", CF_ACCESS_AUD: "aud-df", ALLOWED_EMAILS: "alice@example.com", CANARY_REPOS: "owner/app", REPO_OWNERS: "owner" };
    const worker = createHostedWorker({ wasm: new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm")), dbWasm, tableWasm, authOverrides: { fetchFn: jwksFetch } });
    const wq = await worker.fetch(new Request(`${origin}/act`, { method: "POST", headers: { ...jwtHeaders, origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ command: "packs db query", actionId: "run-sql", op: "db.query", version: "readonly-v1", field_sql: "SELECT label, amount FROM invoices", field_limit: "25" }) }), env);
    assert.equal(wq.status, 303);
    const wid = runIdOf(wq.headers.get("location") ?? "");
    const wf = await worker.fetch(new Request(`${origin}/act`, { method: "POST", headers: { ...jwtHeaders, origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ command: `packs db run ${wid}`, actionId: "filter-sql", op: "db.filter", version: wid, field_query: "beta", field_sort_col: "amount", field_dir: "desc", field_csv: "on" }) }), env);
    assert.equal(wf.status, 303);
    assert.notEqual(runIdOf(wf.headers.get("location") ?? ""), wid);

    // Another copy of the Worker says it doesn't have that run, instead of showing its own first one.
    const other = createHostedWorker({ wasm: new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm")), dbWasm, tableWasm, authOverrides: { fetchFn: jwksFetch } });
    await other.fetch(new Request(`${origin}/act`, { method: "POST", headers: { ...jwtHeaders, origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ command: "packs db query", actionId: "run-sql", op: "db.query", version: "readonly-v1", field_sql: "SELECT 'elsewhere' AS label", field_limit: "25" }) }), env);
    const missed = await (await other.fetch(new Request(`${origin}/?q=${encodeURIComponent(`packs db run ${wid}`)}`, { headers: jwtHeaders }), env)).text();
    assert.ok(missed.includes("was not found for this viewer") && !missed.includes("elsewhere"));
  } finally {
    raw.close();
  }
});

test("sorting a column that mixes numbers and text puts the numbers first", (t) => {
  const mods = loadRunnerTestMods(t);
  if (!mods) return;
  const engine = createTableEngine(mods.tableWasm);
  const rows = Array.from({ length: 240 }, (_, i) => [`${(i * 97) % 211}${i % 3 === 0 ? "abcdef"[i % 6] : ""}`]);
  assert.equal(engine.queryTable(["v"], rows, { sortCol: "v", dir: "asc" }).matchedRows, 240);
  const mixed = [["1a"], ["10"], ["NULL"], ["9"]];
  assert.deepEqual(engine.queryTable(["v"], mixed, { sortCol: "v", dir: "asc" }).indices, [3, 1, 0, 2]);
});
