import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { localLive } from "../scripts/canary-live.ts";
import { openDb } from "../src/db.ts";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { hostedAccessAuth } from "../src/canary/auth.ts";
import { openView, viewFor, workspace } from "../src/canary/pack.ts";
import { composePlugins, createDbPluginBundle, defaultSurfacePlugins, logsPlugin } from "../src/canary/plugins.ts";
import { resolver } from "../src/canary/resolve.ts";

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
    assert.ok(loc.includes("packs%20db%20run%20q-1") || loc.includes("packs+db+run+q-1"), `unexpected redirect: ${loc}`);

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
    assert.match(decodeURIComponent(loc), /packs db run q-1/);
    const page = await (await app.fetch(new Request(`http://localhost${loc}`, {
      headers: { cookie: "dovre_canary=live-tok" },
    }))).text();
    assert.ok(page.includes('data-surface-ssr="true"'));
    assert.ok(page.includes("Safe CSV"));
  } finally {
    live.close();
  }
});
