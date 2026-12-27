import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { openDb, type D1 } from "../src/db.ts";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { validateActions } from "../src/canary/blocks.ts";
import { createHostedWorker, type HostedBindings } from "../src/canary/hosted-worker.ts";
import { navigation } from "../src/canary/navigation.ts";
import { workspace } from "../src/canary/pack.ts";
import {
  composePlugins,
  createDbEngine,
  createDbPluginBundle,
  createDbSchemaCache,
  type SqlSchemaCatalog,
} from "../src/canary/plugins.ts";
import { resolver } from "../src/canary/resolve.ts";

let cachedMods:
  | {
      coreWasm: WebAssembly.Module;
      dbWasm: WebAssembly.Module;
      tableWasm: WebAssembly.Module;
      core: ReturnType<typeof resolver>;
    }
  | undefined;

function loadMods(t: TestContext) {
  if (
    !existsSync("dist/canary/resolve.wasm") ||
    !existsSync("dist/canary/db.wasm") ||
    !existsSync("dist/canary/table.wasm")
  ) {
    t.skip("dist/canary/*.wasm not built (run pnpm canary:build first)");
    return undefined;
  }
  if (!cachedMods) {
    const coreWasm = new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm"));
    cachedMods = {
      coreWasm,
      dbWasm: new WebAssembly.Module(readFileSync("dist/canary/db.wasm")),
      tableWasm: new WebAssembly.Module(readFileSync("dist/canary/table.wasm")),
      core: resolver(coreWasm),
    };
  }
  return cachedMods;
}

const SAMPLE_SCHEMA: SqlSchemaCatalog = {
  tables: [
    { name: "items", kind: "table" },
    { name: "item_events", kind: "table" },
    { name: "active_items", kind: "view" },
  ],
  columns: [
    { table: "items", name: "id", type: "INTEGER" },
    { table: "items", name: "name", type: "TEXT" },
    { table: "items", name: "status", type: "TEXT" },
    { table: "item_events", name: "item_id", type: "INTEGER" },
    { table: "item_events", name: "note", type: "TEXT" },
  ],
};

function seedDb() {
  const { DB, raw } = openDb({ path: ":memory:" });
  raw.exec(`
    CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL, status TEXT);
    CREATE TABLE item_events (id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL, note TEXT);
    CREATE VIEW active_items AS SELECT id, name FROM items WHERE status = 'open';
  `);
  return { DB, raw };
}

test("db.wasm and resolve.wasm stay within size budgets", (t) => {
  if (!existsSync("dist/canary/db.wasm") || !existsSync("dist/canary/resolve.wasm")) {
    t.skip("dist/canary/*.wasm not built");
    return;
  }
  assert.ok(statSync("dist/canary/db.wasm").size < 85 * 1024, "db.wasm exceeded 85 KiB");
  assert.ok(statSync("dist/canary/resolve.wasm").size <= 110 * 1024, "resolve.wasm exceeded 110 KiB");
});

test("dbEngine.completeSql covers all SQL contexts, UTF-16 emoji offsets, and string suppression", (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const dbEngine = createDbEngine(mods.dbWasm);

  const start = dbEngine.completeSql("", 0, SAMPLE_SCHEMA);
  assert.equal(start.context, "start");
  assert.ok(start.items.some((i) => i.kind === "snippet" && i.insert === "SELECT * FROM "));
  assert.ok(start.items.some((i) => i.kind === "snippet" && i.insert === "SELECT * FROM items LIMIT 25"));

  const tbl = dbEngine.completeSql("SELECT * FROM ac", 16, SAMPLE_SCHEMA);
  assert.equal(tbl.context, "table");
  assert.equal(tbl.replaceStart, 14);
  assert.equal(tbl.replaceEnd, 16);
  assert.ok(tbl.items.some((i) => i.kind === "view" && i.label === "active_items"));
  assert.ok(!tbl.items.some((i) => i.label === "item_events"));

  const qual = dbEngine.completeSql("SELECT e.no FROM item_events AS e", 11, SAMPLE_SCHEMA);
  assert.equal(qual.context, "qualified");
  assert.equal(qual.replaceStart, 9);
  assert.equal(qual.replaceEnd, 11);
  assert.deepEqual(qual.items.map((i) => i.label), ["note"]);
  assert.equal(qual.items[0]?.detail, "TEXT · item_events");

  const col = dbEngine.completeSql("SELECT * FROM items WHERE st", 28, SAMPLE_SCHEMA);
  assert.equal(col.context, "column");
  assert.equal(col.replaceStart, 26);
  assert.ok(col.items.some((i) => i.kind === "col" && i.label === "status"));
  assert.ok(!col.items.some((i) => i.label === "note"));

  const clause = dbEngine.completeSql("SELECT * FROM items ", 20, SAMPLE_SCHEMA);
  assert.equal(clause.context, "clause");
  assert.ok(clause.items.some((i) => i.label === "WHERE "));
  assert.ok(clause.items.some((i) => i.label === "LIMIT 25"));

  const emojiSql = "SELECT '🚀' AS e, i.na FROM items i";
  const cur = emojiSql.indexOf(".na") + 3;
  const emoji = dbEngine.completeSql(emojiSql, cur, SAMPLE_SCHEMA);
  assert.equal(emoji.context, "qualified");
  assert.equal(emoji.replaceStart, cur - 2);
  assert.equal(emoji.replaceEnd, cur);
  assert.equal(emoji.items[0]?.label, "name");

  const litSql = "SELECT * FROM items WHERE name = '";
  const lit = dbEngine.completeSql(litSql, litSql.length, SAMPLE_SCHEMA);
  assert.equal(lit.context, "literal");
  assert.deepEqual(lit.items, []);
});

test("validateActions accepts valid assist descriptors and rejects invalid ones", () => {
  const valid = validateActions([{
    id: "run-sql",
    op: "db.query",
    label: "Run",
    question: "Run?",
    writeKind: "db.query",
    version: "v1",
    fields: [{ name: "sql", label: "SQL", kind: "textarea", assist: { pack: "db", action: "sql" } }],
  }]);
  assert.deepEqual(valid[0]?.fields?.[0]?.assist, { pack: "db", action: "sql" });

  assert.throws(() => validateActions([{
    id: "bad-kind",
    op: "db.query",
    label: "Run",
    question: "Run?",
    writeKind: "db.query",
    version: "v1",
    fields: [{ name: "ok", label: "Ok", kind: "checkbox", assist: { pack: "db", action: "sql" } }],
  }]), /Only text or textarea/);

  assert.throws(() => validateActions([{
    id: "bad-key",
    op: "db.query",
    label: "Run",
    question: "Run?",
    writeKind: "db.query",
    version: "v1",
    fields: [{ name: "sql", label: "SQL", kind: "textarea", assist: { pack: "Bad!", action: "sql" } }],
  }]), /Invalid key/);
});

test("createDbSchemaCache excludes _cf_* tables and caches results for ttlMs", async () => {
  let masterQueries = 0;
  let nowMs = 1_000;
  const fakeDb: D1 = {
    prepare(sql: string) {
      if (sql.includes("sqlite_master")) {
        masterQueries += 1;
        assert.match(sql, /NOT GLOB '_cf_\*'/);
        assert.match(sql, /NOT GLOB 'sqlite_\*'/);
        return {
          bind() { return this; },
          async all<T>() {
            return { results: [{ name: "items", type: "table" }] as unknown as T[] };
          },
          async first<T>() { return null as T | null; },
          async run() { return { results: [], success: true as const, meta: { changes: 0 } }; },
        };
      }
      if (sql.includes("_cf_")) throw new Error("SQLITE_AUTH: _cf_ table touched");
      return {
        bind() { return this; },
        async all<T>() {
          return { results: [{ name: "id", type: "INTEGER" }, { name: "name", type: "TEXT" }] as unknown as T[] };
        },
        async first<T>() { return null as T | null; },
        async run() { return { results: [], success: true as const, meta: { changes: 0 } }; },
      };
    },
    async batch() { return []; },
  };

  const cache = createDbSchemaCache(fakeDb, { ttlMs: 30_000, now: () => nowMs });
  const first = await cache.get();
  const second = await cache.get();
  assert.equal(masterQueries, 1);
  assert.deepEqual(first, second);
  assert.deepEqual(first.tables, [{ name: "items", kind: "table" }]);

  nowMs += 30_001;
  await cache.get();
  assert.equal(masterQueries, 2);
});

test("a schema read that fails is tried again soon, and keeps the last tables it read", async (t) => {
  t.mock.method(console, "error", () => {});
  let nowMs = 1_000;
  let down = true;
  const { DB, raw } = seedDb();
  const flaky: D1 = {
    prepare(sql: string) {
      if (down) throw new Error("D1 down");
      return DB.prepare(sql);
    },
    batch: DB.batch.bind(DB),
  };
  const cache = createDbSchemaCache(flaky, { ttlMs: 30_000, now: () => nowMs });
  assert.deepEqual((await cache.get()).tables, []);
  down = false;
  nowMs += 2_001;
  const read = await cache.get();
  assert.ok(read.tables.some((x) => x.name === "items"));
  down = true;
  nowMs += 30_001;
  assert.deepEqual(await cache.get(), read, "the last schema stays while the database is down");
  raw.close();
});

test("a table or column whose name has a tab or line break is not offered", async () => {
  const { DB, raw } = seedDb();
  raw.exec('CREATE TABLE "odd\tname" (id INTEGER); CREATE TABLE plain ("a\nb" TEXT, ok TEXT);');
  const schema = await createDbSchemaCache(DB).get();
  assert.ok(!schema.tables.some((x) => x.name.includes("\t")));
  assert.deepEqual(schema.columns.filter((c) => c.table === "plain").map((c) => c.name), ["ok"]);
  raw.close();
});

test("every SQLite keyword used as a table or column name is inserted so that it runs", (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const dbEngine = createDbEngine(mods.dbWasm);
  const words = "add all alter and as autoincrement between by case check collate column commit constraint create cross current_date current_time current_timestamp default deferrable delete desc distinct drop else end escape except exists filter foreign full generated glob group having in index indexed inner insert intersect into is isnull left like limit materialized natural not nothing notnull null offset on or order outer over partition plan pragma primary raise range references regexp rename replace returning right rollback row rows set table then to transaction trigger union unique update using vacuum values view virtual when where window with without".split(" ");
  const { raw } = seedDb();
  for (const word of words) {
    raw.exec(`CREATE TABLE "${word}" ("${word}" TEXT); INSERT INTO "${word}" VALUES ('mine')`);
    const schema: SqlSchemaCatalog = { tables: [{ name: word, kind: "table" }], columns: [{ table: word, name: word, type: "TEXT" }] };
    const table = dbEngine.completeSql("SELECT * FROM ", 14, schema).items[0]!.insert;
    const text = `SELECT  FROM "${word}"`;
    const column = dbEngine.completeSql(text, 7, schema).items.find((i) => i.kind === "col")!.insert;
    assert.deepEqual({ ...raw.prepare(`SELECT ${column} AS v FROM ${table}`).get() }, { v: "mine" }, word);
    raw.exec(`DROP TABLE "${word}"`);
  }
  raw.close();
});

test("GET /api/assist works on local + hosted apps, enforces auth/limits, and renders assist attributes", async (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const { DB, raw } = seedDb();
  const origPrepare = DB.prepare.bind(DB);
  let masterReads = 0;
  const proxyDb: D1 = {
    prepare(sql: string) {
      if (sql.includes("sqlite_master")) masterReads += 1;
      if (sql.includes("_cf_KV")) throw new Error("SQLITE_AUTH");
      return origPrepare(sql);
    },
    batch: DB.batch.bind(DB),
  };

  const bundle = createDbPluginBundle({ wasm: mods.dbWasm, db: proxyDb, tableWasm: mods.tableWasm });
  const composed = composePlugins([bundle.plugin]);
  const views = workspace("Test", composed.packsFor({ now: Date.now() }), () => [
    { command: "now", title: "Now", summary: "Now", layout: "overview", sections: [] },
    { command: "today", title: "Today", summary: "Today", layout: "overview", sections: [] },
  ]);
  const app = createWorkspaceApp(mods.core, "tok", views, undefined, { db: proxyDb, handle: bundle.handleAction }, undefined, undefined, composed.surfaces, [bundle.plugin]);

  // Unauthenticated denied (404).
  assert.equal((await app.request("http://localhost/api/assist?pack=db&action=sql&text=&cursor=0")).status, 404);

  const authHeaders = { cookie: "dovre_canary=tok" };
  // Unknown pack or action -> 404.
  assert.equal((await app.request("http://localhost/api/assist?pack=missing&action=sql&text=&cursor=0", { headers: authHeaders })).status, 404);
  assert.equal((await app.request("http://localhost/api/assist?pack=db&action=other&text=&cursor=0", { headers: authHeaders })).status, 404);

  // Oversized text -> 400.
  const tooLong = "x".repeat(4097);
  assert.equal((await app.request(`http://localhost/api/assist?pack=db&action=sql&text=${tooLong}&cursor=0`, { headers: authHeaders })).status, 400);

  // Valid qualified completion + cache hit on second call.
  const q1 = encodeURIComponent("SELECT i.na FROM items AS i");
  const r1 = await app.request(`http://localhost/api/assist?pack=db&action=sql&text=${q1}&cursor=11`, { headers: authHeaders });
  assert.equal(r1.status, 200);
  const body1 = (await r1.json()) as { context: string; items: { label: string }[]; quick: string[] };
  assert.equal(body1.context, "qualified");
  assert.deepEqual(body1.items.map((i) => i.label), ["name"]);
  assert.ok(body1.quick.includes("LIMIT 25"));

  const r2 = await app.request(`http://localhost/api/assist?pack=db&action=sql&text=${q1}&cursor=11`, { headers: authHeaders });
  assert.equal(r2.status, 200);
  assert.equal(masterReads, 1, "expected 30s schema cache hit");

  // SQL Runner HTML exposes assist attributes & wrapper without inline style.
  const pageRes = await app.request("http://localhost/?q=packs+db+query", { headers: authHeaders });
  assert.equal(pageRes.status, 200);
  const pageHtml = await pageRes.text();
  assert.match(pageHtml, /class="cx-assist-wrap"/);
  assert.match(pageHtml, /data-assist-pack="db"/);
  assert.match(pageHtml, /data-assist-action="sql"/);
  assert.match(pageHtml, /autocapitalize="off"/);
  assert.match(pageHtml, /spellcheck="false"/);
  assert.doesNotMatch(pageHtml, /\sstyle="/i);

  // Client script parses cleanly with zero innerHTML.
  assert.doesNotThrow(() => new Function(navigation));
  assert.doesNotMatch(navigation, /\.innerHTML\b/);
  assert.match(navigation, /function mountAssistInputs\(/);

  // Hosted worker wiring also exposes GET /api/assist.
  const hosted = createHostedWorker({
    wasm: mods.coreWasm,
    dbWasm: mods.dbWasm,
    tableWasm: mods.tableWasm,
    authOverrides: {
      fetchFn: async () => new Response(JSON.stringify({ keys: [] })),
    },
  });
  const env: HostedBindings = {
    DB: proxyDb,
    ALLOWED_EMAILS: "alice@example.com",
  };
  assert.equal((await hosted.fetch(new Request("https://canary.example.com/api/assist?pack=db&action=sql&text=&cursor=0"), env)).status, 404);
  raw.close();
});

test("SQL playground completes executable joins in both directions and CHECK values without sampling rows", async t => {
  const mods = loadMods(t);
  if (!mods) return;
  const { DB, raw } = openDb({ path: ":memory:", dir: new URL("../scripts/sql-playground/", import.meta.url) });
  t.after(() => raw.close());
  const { createDbAssistHandler } = await import("../src/canary/plugins/db-intel.ts");
  const handler = createDbAssistHandler(DB, createDbEngine(mods.dbWasm));
  async function items(text: string) {
    const result = await handler({ action: "sql", text, cursor: text.length });
    assert.ok(result);
    return result.items;
  }
  const start = "SELECT o.id FROM orders AS o JOIN ";
  const joins = (await items(start)).filter(i => i.kind === "join");
  assert.deepEqual(joins.map(i => i.label).sort(), ["customers c", "payments p"]);
  for (const item of joins) assert.ok(raw.prepare(start + item.insert).all().length);
  const joined = start + joins.find(i => i.label === "customers c")!.insert;
  const filter = joined + " WHERE o.status = ";
  const choices = (await items(filter)).filter(i => i.kind === "value");
  assert.deepEqual(choices.map(i => i.insert), ["'paid'", "'pending'", "'refunded'"]);
  assert.equal(raw.prepare(filter + choices[0].insert).all().length, 1);
  const reverse = "SELECT c.id FROM customers c LEFT JOIN ord";
  assert.match((await items(reverse))[0].insert, /^orders o ON o\."customer_id" = c\."id"$/);
  for (const sql of ["SELECT * FROM orders o CROSS JOIN ", "SELECT 'FROM orders o JOIN ", "SELECT * FROM orders o -- JOIN ",
    "SELECT * FROM orders o WHERE o.total = ", "SELECT * FROM orders WHERE status = '"]) {
    assert.ok(!(await items(sql)).some(i => ["join", "value"].includes(i.kind)), sql);
  }
});
