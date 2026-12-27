import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { openDb } from "../src/db.ts";
import { validateBlocks } from "../src/canary/blocks.ts";
import { openView, workspace } from "../src/canary/pack.ts";
import {
  composePlugins,
  createDbEngine,
  createTableEngine,
  dbPlugin,
  defaultSurfacePlugins,
  runSafeDbQuery,
} from "../src/canary/plugins.ts";
import { renderSurface } from "../src/canary/render-surface.ts";
import { resolver } from "../src/canary/resolve.ts";

let cachedDbMods:
  | {
      dbWasm: WebAssembly.Module;
      tableWasm: WebAssembly.Module;
      resolveWasm: WebAssembly.Module;
      dbEngine: ReturnType<typeof createDbEngine>;
      tableEngine: ReturnType<typeof createTableEngine>;
      core: ReturnType<typeof resolver>;
    }
  | undefined;

function loadDbTestMods(t: TestContext) {
  if (!existsSync("dist/canary/db.wasm") || !existsSync("dist/canary/table.wasm") || !existsSync("dist/canary/resolve.wasm")) {
    t.skip("dist/canary/*.wasm not built (run pnpm canary:build first)");
    return undefined;
  }
  if (!cachedDbMods) {
    const dbWasm = new WebAssembly.Module(readFileSync("dist/canary/db.wasm"));
    const tableWasm = new WebAssembly.Module(readFileSync("dist/canary/table.wasm"));
    const resolveWasm = new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm"));
    cachedDbMods = {
      dbWasm,
      tableWasm,
      resolveWasm,
      dbEngine: createDbEngine(dbWasm),
      tableEngine: createTableEngine(tableWasm),
      core: resolver(resolveWasm),
    };
  }
  return cachedDbMods;
}

test("db.wasm stays lean and core resolve.wasm remains untouched", (t) => {
  if (!loadDbTestMods(t)) return;
  const dbSize = statSync("dist/canary/db.wasm").size;
  const resolveSize = statSync("dist/canary/resolve.wasm").size;
  assert.ok(dbSize < 75 * 1024, `expected db.wasm < 75 KiB, got ${dbSize} bytes`);
  assert.ok(resolveSize <= 110 * 1024, `expected resolve.wasm <= 110 KiB, got ${resolveSize} bytes`);
});

test("guardSql allows safe reads, injects LIMIT, and preserves comments/strings", (t) => {
  const mods = loadDbTestMods(t);
  if (!mods) return;
  const { dbEngine } = mods;
  const sel = dbEngine.guardSql("SELECT id, title FROM tasks;");
  assert.deepEqual(sel, { ok: true, kind: "select", sql: "SELECT id, title FROM tasks LIMIT 100" });

  const customMax = dbEngine.guardSql("SELECT * FROM tasks", 25);
  assert.deepEqual(customMax, { ok: true, kind: "select", sql: "SELECT * FROM tasks LIMIT 25" });

  const withLimit = dbEngine.guardSql("SELECT * FROM tasks LIMIT 10", 50);
  assert.deepEqual(withLimit, { ok: true, kind: "select", sql: "SELECT * FROM tasks LIMIT 10" });

  const cte = dbEngine.guardSql("WITH recent AS (SELECT 1 AS x) SELECT * FROM recent");
  assert.equal(cte.ok, true);
  if (cte.ok) {
    assert.equal(cte.kind, "select");
    assert.equal(cte.sql, "WITH recent AS (SELECT 1 AS x) SELECT * FROM recent LIMIT 100");
  }

  const explain = dbEngine.guardSql("EXPLAIN QUERY PLAN SELECT * FROM tasks");
  assert.deepEqual(explain, { ok: true, kind: "explain", sql: "EXPLAIN QUERY PLAN SELECT * FROM tasks" });

  const pragma = dbEngine.guardSql("PRAGMA table_info(tasks)");
  assert.deepEqual(pragma, { ok: true, kind: "pragma", sql: "PRAGMA table_info(tasks)" });

  const strLit = dbEngine.guardSql("SELECT 'DELETE FROM x' AS note");
  assert.equal(strLit.ok, true);

  const leadingComment = dbEngine.guardSql("-- DROP TABLE x\nSELECT 1");
  assert.equal(leadingComment.ok, true);

  const trailingComment = dbEngine.guardSql("SELECT 1 -- trailing", 15);
  assert.deepEqual(trailingComment, { ok: true, kind: "select", sql: "SELECT 1 -- trailing\nLIMIT 15" });
});

test("guardSql rejects stacked queries, writes, DDL, unsafe PRAGMAs, unclosed tokens, and bad LIMITs", (t) => {
  const mods = loadDbTestMods(t);
  if (!mods) return;
  const { dbEngine } = mods;
  const rejected: [string, string][] = [
    ["   ", "empty"],
    [";", "empty"],
    ["SELECT 1; SELECT 2", "multi_statement"],
    ["SELECT 1; DROP TABLE tasks", "multi_statement"],
    ["SELECT/*ok*/1;DELETE FROM x", "multi_statement"],
    ["INSERT INTO tasks VALUES (1)", "forbidden_keyword"],
    ["UPDATE tasks SET title = 'x'", "forbidden_keyword"],
    ["DELETE FROM tasks", "forbidden_keyword"],
    ["DROP TABLE tasks", "forbidden_keyword"],
    ["ALTER TABLE tasks ADD COLUMN x TEXT", "forbidden_keyword"],
    ["CREATE TABLE evil (id INT)", "forbidden_keyword"],
    ["REPLACE INTO tasks VALUES (1)", "forbidden_keyword"],
    ["ATTACH DATABASE ':memory:' AS aux", "forbidden_keyword"],
    ["DETACH DATABASE aux", "forbidden_keyword"],
    ["VACUUM", "forbidden_keyword"],
    ["BEGIN", "forbidden_keyword"],
    ["SELECT load_extension('evil')", "forbidden_keyword"],
    ["WITH d AS (DELETE FROM tasks) SELECT * FROM d", "forbidden_keyword"],
    ["EXPLAIN DELETE FROM tasks", "forbidden_keyword"],
    ["PRAGMA writable_schema = 1", "unsafe_pragma"],
    ["PRAGMA foreign_keys = OFF", "unsafe_pragma"],
    ["PRAGMA foreign_keys", "unsafe_pragma"],
    ["SELECT * FROM tasks LIMIT 9999", "limit_exceeded"],
    ["SELECT * FROM tasks LIMIT 0", "limit_exceeded"],
    ["SELECT * FROM tasks LIMIT -1", "limit_exceeded"],
    ["SELECT * FROM tasks LIMIT 1, 50", "limit_exceeded"],
    ["SELECT 'unclosed", "unclosed_string"],
    ["SELECT \"unclosed", "unclosed_ident"],
    ["SELECT /* unclosed", "unclosed_comment"],
  ];

  for (const [sql, expectedCode] of rejected) {
    const res = dbEngine.guardSql(sql, 100);
    assert.equal(res.ok, false, `expected "${sql}" to be rejected`);
    if (!res.ok) assert.equal(res.code, expectedCode, `wrong error code for "${sql}": got ${res.code} (${res.message})`);
  }
});

test("renderSurface renders sql surfaces with SSR tokens and escapes XSS", (t) => {
  const mods = loadDbTestMods(t);
  if (!mods) return;
  const { dbWasm, core } = mods;
  const composed = composePlugins(defaultSurfacePlugins({ db: dbWasm }));
  const html = String(
    renderSurface(
      {
        kind: "surface",
        id: "sql-xss",
        mount: "sql",
        title: "Sample",
        fallback: "SELECT id, '<script>alert(1)</script>' FROM tasks -- comment\nWHERE n = 42",
        props: { readonly: true },
      },
      core,
      composed.surfaces,
    ),
  );
  assert.ok(html.includes('data-surface-ssr="true"'));
  assert.ok(html.includes('data-tok="kw"'));
  assert.ok(html.includes('data-tok="str"'));
  assert.ok(html.includes('data-tok="num"'));
  assert.ok(html.includes('data-tok="comment"'));
  assert.ok(html.includes("read-only"));
  assert.ok(!html.includes("<script>"), "script tag must be HTML-escaped");
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
});

test("analyzePlan computes tree depths and scan/index/temp tones", (t) => {
  const mods = loadDbTestMods(t);
  if (!mods) return;
  const { dbEngine } = mods;
  const plan = dbEngine.analyzePlan([
    { id: 2, parent: 0, detail: "SCAN items" },
    { id: 5, parent: 2, detail: "SEARCH item_events USING INDEX idx_events_item (item_id=?)" },
    { id: 9, parent: 0, detail: "USE TEMP B-TREE FOR ORDER BY" },
  ]);
  assert.equal(plan.steps, 3);
  assert.equal(plan.scans, 1);
  assert.equal(plan.indexes, 1);
  assert.equal(plan.temps, 1);
  assert.deepEqual(
    plan.nodes.map((n) => [n.depth, n.tone, n.kind]),
    [
      [0, "bad", "scan"],
      [1, "ok", "index"],
      [0, "warn", "temp"],
    ],
  );
});

test("dbPlugin explores live SQLite schema, resolves underscore table names, and enforces read-only queries", async (t) => {
  const mods = loadDbTestMods(t);
  if (!mods) return;
  const { dbWasm, tableWasm, dbEngine, tableEngine, core } = mods;
  const { DB, raw } = openDb({ path: ":memory:" });
  try {
    raw.exec(`
      CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE item_events (id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL, note TEXT NOT NULL);
      CREATE INDEX idx_events_item ON item_events (item_id);
      INSERT INTO items (id, name) VALUES (1, 'alpha'), (2, 'beta');
      INSERT INTO item_events (id, item_id, note) VALUES
        (1, 1, '<script>alert(1)</script>\nline2'),
        (2, 1, 'style=color:red javascript:void(0)'),
        (3, 2, '=SUM(A1)');
    `);

    const composed = composePlugins([dbPlugin({ wasm: dbWasm, db: DB, tableWasm })]);
    const packs = composed.packsFor({ now: Date.now() });
    const ws = workspace("DB Test", packs, () => [
      { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
      { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
    ]);

    // Overview lists user tables and links to item_events.
    const overview = await openView(ws, "packs db");
    assert.ok(overview.view?.blocks);
    const objTable = overview.view.blocks.find((b) => b.kind === "table");
    assert.ok(objTable && objTable.kind === "table");
    assert.ok(objTable.rows.some((r) => r.command === "packs db table item_events"));

    // Resolve underscore table name through core resolve.wasm.
    const resolved = core.resolve(ws.operations, "packs db table item_events");
    assert.equal(resolved.ok, true);
    if (resolved.ok) assert.equal(resolved.command, "packs db table item_events");

    // Table detail loads DDL surface, columns, indexes, and sanitized sample rows.
    const detail = await openView(ws, "packs db table item_events");
    assert.ok(detail.view?.blocks);
    const ddlSurface = detail.view.blocks.find((b) => b.kind === "surface" && b.mount === "sql");
    assert.ok(ddlSurface && ddlSurface.kind === "surface");
    const ddlHtml = String(renderSurface(ddlSurface, core, composed.surfaces));
    assert.ok(ddlHtml.includes('data-surface-ssr="true"') && ddlHtml.includes('data-tok="kw"'));
    assert.ok(detail.view.blocks.some((b) => b.kind === "table" && b.title === "Columns"));
    assert.ok(detail.view.blocks.some((b) => b.kind === "table" && b.title === "Indexes"));
    assert.ok(detail.view.blocks.some((b) => b.kind === "table" && b.title === "Sample rows"));

    // Missing table returns clean not-found view.
    const missing = await openView(ws, "packs db table nonexistent");
    assert.equal(missing.view?.summary, "Object not found");

    // Safe query runner returns guarded SQL, plan, rows, CSV, and valid blocks.
    const okRes = await runSafeDbQuery(DB, dbEngine, "SELECT * FROM item_events ORDER BY id DESC", {
      maxRows: 10,
      tableEngine,
    });
    assert.equal(okRes.ok, true);
    if (okRes.ok) {
      assert.equal(okRes.sql, "SELECT * FROM item_events ORDER BY id DESC LIMIT 10");
      assert.equal(okRes.rows.length, 3);
      assert.ok(okRes.csv?.includes("'=SUM(A1)"));
      assert.doesNotThrow(() => validateBlocks(okRes.blocks));
    }

    // Write attempt rejected before touching SQLite; row count unchanged.
    const badRes = await runSafeDbQuery(DB, dbEngine, "DELETE FROM item_events");
    assert.equal(badRes.ok, false);
    const count = await DB.prepare("SELECT COUNT(*) AS n FROM item_events").first<{ n: number }>();
    assert.equal(count?.n, 3);
  } finally {
    raw.close();
  }
});

test("dbPlugin isolates SQLITE_AUTH failures on PRAGMA index_list / EXPLAIN QUERY PLAN and loads views", async (t) => {
  const mods = loadDbTestMods(t);
  if (!mods) return;
  const { dbWasm, tableWasm, dbEngine, core } = mods;
  const { DB, raw } = openDb({ path: ":memory:" });
  try {
    raw.exec(`
      CREATE TABLE orders (id INTEGER PRIMARY KEY, amount TEXT NOT NULL);
      INSERT INTO orders (id, amount) VALUES (1, '$90'), (2, '$1,200');
      CREATE VIEW v_orders AS SELECT id, amount FROM orders;
    `);
    const restricted = new Proxy(DB, {
      get(target, prop) {
        if (prop === "prepare") {
          return (sql: string) => {
            if (/^PRAGMA index_list/i.test(sql) || /^EXPLAIN QUERY PLAN/i.test(sql)) {
              throw new Error("D1_ERROR: not authorized: SQLITE_AUTH");
            }
            return target.prepare(sql);
          };
        }
        const v = Reflect.get(target, prop);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });

    const composed = composePlugins([dbPlugin({ wasm: dbWasm, db: restricted, tableWasm })]);
    const ws = workspace("DB View Test", composed.packsFor({ now: Date.now() }), () => [
      { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
      { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
    ]);

    const overview = await openView(ws, "packs db");
    const objTbl = overview.view?.blocks?.find((b) => b.kind === "table");
    assert.ok(objTbl && objTbl.kind === "table");
    assert.ok(objTbl.rows.some((r) => r.command === "packs db table v_orders"));

    const logged = t.mock.method(console, "error", () => {});
    const viewDetail = await openView(ws, "packs db table v_orders");
    // What couldn't be read is named and logged, and shows a dash rather than a zero.
    assert.equal(logged.mock.callCount(), 2);
    assert.ok(viewDetail.view?.blocks?.some((b) => b.kind === "properties" && b.fields[0].value === "indexes, query plan"));
    assert.ok(viewDetail.view?.blocks?.some((b) => b.kind === "metrics" && b.items.some((m) => m.label === "Indexes" && m.value === "\u2014")));
    assert.equal(viewDetail.problem, undefined);
    assert.ok(viewDetail.view?.blocks?.some((b) => b.kind === "surface" && b.mount === "sql"));
    assert.ok(viewDetail.view?.blocks?.some((b) => b.kind === "table" && b.title === "Columns"));
    assert.ok(viewDetail.view?.blocks?.some((b) => b.kind === "table" && b.title === "Sample rows"));

    const qr = await runSafeDbQuery(restricted, dbEngine, "SELECT * FROM v_orders");
    assert.equal(qr.ok, true);
    if (qr.ok) {
      assert.equal(qr.rows.length, 2);
      assert.equal(qr.plan.steps, 0);
    }

    const resolved = core.resolve(ws.operations, "packs db table v_orders");
    assert.equal(resolved.ok, true);
  } finally {
    raw.close();
  }
});
