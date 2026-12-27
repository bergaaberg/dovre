import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { openDb } from "../src/db.ts";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { validateActions } from "../src/canary/blocks.ts";
import { navigation } from "../src/canary/navigation.ts";
import { openView, workspace } from "../src/canary/pack.ts";
import {
  composePlugins,
  createDbEngine,
  createDbPluginBundle,
  createJsonEngine,
  createMarkdownEngine,
  jsonPlugin,
  type JsonSource,
} from "../src/canary/plugins.ts";
import { resolver } from "../src/canary/resolve.ts";

let cached:
  | {
      core: ReturnType<typeof resolver>;
      dbWasm: WebAssembly.Module;
      jsonWasm: WebAssembly.Module;
      mdWasm: WebAssembly.Module;
      tableWasm: WebAssembly.Module;
    }
  | undefined;

function loadMods(t: TestContext) {
  const paths = [
    "dist/canary/resolve.wasm",
    "dist/canary/db.wasm",
    "dist/canary/json.wasm",
    "dist/canary/markdown.wasm",
    "dist/canary/table.wasm",
  ];
  if (!paths.every((p) => existsSync(p))) {
    t.skip("dist/canary/*.wasm not built (run pnpm canary:build first)");
    return undefined;
  }
  if (!cached) {
    cached = {
      core: resolver(new WebAssembly.Module(readFileSync("dist/canary/resolve.wasm"))),
      dbWasm: new WebAssembly.Module(readFileSync("dist/canary/db.wasm")),
      jsonWasm: new WebAssembly.Module(readFileSync("dist/canary/json.wasm")),
      mdWasm: new WebAssembly.Module(readFileSync("dist/canary/markdown.wasm")),
      tableWasm: new WebAssembly.Module(readFileSync("dist/canary/table.wasm")),
    };
  }
  return cached;
}

test("formatter Wasm plugins stay within size budgets", (t) => {
  const checks: [string, number][] = [
    ["dist/canary/resolve.wasm", 110 * 1024],
    ["dist/canary/db.wasm", 85 * 1024],
    ["dist/canary/json.wasm", 70 * 1024],
    ["dist/canary/markdown.wasm", 60 * 1024],
  ];
  if (!checks.every(([p]) => existsSync(p))) {
    t.skip("dist/canary/*.wasm not built");
    return;
  }
  for (const [p, max] of checks) {
    const size = statSync(p).size;
    assert.ok(size <= max, `${p} exceeded ${max} bytes (got ${size})`);
  }
});

test("dbEngine.formatSql formats clauses, subqueries, BETWEEN, comments, and preserves dotted keywords", (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const dbEngine = createDbEngine(mods.dbWasm);

  const multi = dbEngine.formatSql(
    "select t.id, t.order, count(*) as n from tasks t left join events e on e.task_id = t.id where t.status = 'open' and t.age between 1 and 10 and (t.flag = -1 or t.kind = 'a') group by t.id having count(*) > 0 order by n desc limit 25;",
  );
  assert.equal(multi.ok, true);
  if (multi.ok) {
    assert.equal(
      multi.sql,
      [
        "SELECT",
        "  t.id,",
        "  t.order,",
        "  COUNT(*) AS n",
        "FROM tasks t",
        "LEFT JOIN events e ON e.task_id = t.id",
        "WHERE t.status = 'open'",
        "  AND t.age BETWEEN 1 AND 10",
        "  AND (t.flag = -1 OR t.kind = 'a')",
        "GROUP BY t.id",
        "HAVING COUNT(*) > 0",
        "ORDER BY n DESC",
        "LIMIT 25;",
      ].join("\n"),
    );
  }

  const single = dbEngine.formatSql("select * from tasks limit 5");
  assert.deepEqual(single, { ok: true, sql: "SELECT *\nFROM tasks\nLIMIT 5" });

  const sub = dbEngine.formatSql("with c as (select id from tasks) select id from c");
  assert.equal(sub.ok, true);
  if (sub.ok) {
    assert.equal(sub.sql, "WITH c AS (\n  SELECT id\n  FROM tasks\n)\nSELECT id\nFROM c");
  }

  const comment = dbEngine.formatSql("select * from tasks -- note\nwhere id = 1");
  assert.deepEqual(comment, { ok: true, sql: "SELECT *\nFROM tasks -- note\nWHERE id = 1" });

  const empty = dbEngine.formatSql("   \n\t ");
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.code, "empty");
});

test("jsonEngine.formatJson formats JSON/NDJSON pretty & compact and refuses lossy input", (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const jsonEngine = createJsonEngine(mods.jsonWasm);

  const raw = '{"big":99999999999999999999999,"esc":"a\\nb\\"c\\u0007","arr":[],"obj":{}}';
  const pretty = jsonEngine.formatJson(raw, "pretty");
  assert.deepEqual(pretty, {
    ok: true,
    format: "json",
    text: '{\n  "big": 99999999999999999999999,\n  "esc": "a\\nb\\"c\\u0007",\n  "arr": [],\n  "obj": {}\n}',
  });
  assert.deepEqual(jsonEngine.formatJson(raw, "compact"), { ok: true, format: "json", text: raw });

  const nd = '{"a":1}\n{"a":2}';
  assert.deepEqual(jsonEngine.formatJson(nd, "pretty"), {
    ok: true,
    format: "ndjson",
    text: '{\n  "a": 1\n}\n\n{\n  "a": 2\n}',
  });
  assert.deepEqual(jsonEngine.formatJson(nd, "compact"), {
    ok: true,
    format: "ndjson",
    text: nd,
  });

  const badNd = jsonEngine.formatJson('{"a":1}\n{"a":2}\nnot-json', "pretty");
  assert.equal(badNd.ok, false);
  if (!badNd.ok) assert.equal(badNd.code, "invalid_json");

  const invalid = jsonEngine.formatJson("{broken", "pretty");
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.equal(invalid.code, "invalid_json");
});

test("markdownEngine.formatMarkdown normalizes structure and preserves fenced code blocks", (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const mdEngine = createMarkdownEngine(mods.mdWasm);

  const raw = "##Title\nLine one   \n\n\n* item\n  + nested\n* [X] done\n+ [] todo\n```js\n  const x = 1;   \n\n  const y = 2;\n```\nEnd";
  const res = mdEngine.formatMarkdown(raw);
  assert.deepEqual(res, {
    ok: true,
    text: [
      "## Title",
      "",
      "Line one  ",
      "",
      "- item",
      "  - nested",
      "- [x] done",
      "- [ ] todo",
      "",
      "```js",
      "  const x = 1;   ",
      "",
      "  const y = 2;",
      "```",
      "",
      "End",
    ].join("\n"),
  });

  const empty = mdEngine.formatMarkdown("   ");
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.code, "empty");
});

test("validateActions accepts assist.format boolean and rejects non-booleans", () => {
  const valid = validateActions([{
    id: "run-sql",
    op: "db.query",
    label: "Run",
    question: "Run?",
    writeKind: "db.query",
    version: "v1",
    fields: [{ name: "sql", label: "SQL", kind: "textarea", assist: { pack: "db", action: "sql", format: true } }],
  }]);
  assert.deepEqual(valid[0]?.fields?.[0]?.assist, { pack: "db", action: "sql", format: true });

  assert.throws(() => validateActions([{
    id: "bad-fmt",
    op: "db.query",
    label: "Run",
    question: "Run?",
    writeKind: "db.query",
    version: "v1",
    fields: [{ name: "sql", label: "SQL", kind: "textarea", assist: { pack: "db", action: "sql", format: "yes" } }],
  }]), /Invalid format flag/);
});

test("jsonPack auto-pretty-prints minified single-line JSON for the json surface", async (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const source: JsonSource = {
    async listDocs() { return [{ name: "tiny.json", bytes: 20 }]; },
    async readDoc(name) { return name === "tiny.json" ? '{"ok":true,"n":42}' : undefined; },
  };
  const composed = composePlugins([jsonPlugin({ wasm: mods.jsonWasm, source })]);
  const views = workspace("Json", composed.packsFor({ now: Date.now() }), () => [
    { command: "now", title: "Now", summary: "Now", layout: "overview", sections: [] },
    { command: "today", title: "Today", summary: "Today", layout: "overview", sections: [] },
  ]);
  const opened = await openView(views, "packs json doc tiny.json");
  const surf = opened.view?.blocks?.find((b) => b.kind === "surface" && b.mount === "json");
  assert.ok(surf && surf.kind === "surface");
  assert.equal(surf.fallback, '{\n  "ok": true,\n  "n": 42\n}');
});

test("POST /api/format enforces auth, strictOrigin, byte limits, and formats SQL & JSON", async (t) => {
  const mods = loadMods(t);
  if (!mods) return;
  const { DB, raw } = openDb({ path: ":memory:" });
  raw.exec("CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT);");
  const jsonSource: JsonSource = {
    async listDocs() { return []; },
    async readDoc() { return undefined; },
  };
  const dbBundle = createDbPluginBundle({ wasm: mods.dbWasm, db: DB, tableWasm: mods.tableWasm });
  const jPlugin = jsonPlugin({ wasm: mods.jsonWasm, source: jsonSource });
  const plugins = [dbBundle.plugin, jPlugin];
  const composed = composePlugins(plugins);
  const views = workspace("Fmt", composed.packsFor({ now: Date.now() }), () => [
    { command: "now", title: "Now", summary: "Now", layout: "overview", sections: [] },
    { command: "today", title: "Today", summary: "Today", layout: "overview", sections: [] },
  ]);
  const app = createWorkspaceApp(mods.core, "tok", views, undefined, { db: DB, handle: dbBundle.handleAction }, undefined, undefined, composed.surfaces, plugins);

  const post = (body: unknown, headers: Record<string, string> = {}) =>
    app.request("http://localhost/api/format", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: "dovre_canary=tok",
        origin: "http://localhost",
        ...headers,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  // Unauthenticated denied (404).
  assert.equal((await post({ pack: "db", action: "sql", text: "select 1" }, { cookie: "" })).status, 404);
  // Cross-origin denied (403) and missing Origin denied (403).
  assert.equal((await post({ pack: "db", action: "sql", text: "select 1" }, { origin: "https://evil.example" })).status, 403);
  const noOriginRes = await app.request("http://localhost/api/format", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: "dovre_canary=tok" },
    body: JSON.stringify({ pack: "db", action: "sql", text: "select 1" }),
  });
  assert.equal(noOriginRes.status, 403);

  // Oversized body rejected (400).
  const big = await post({ pack: "db", action: "sql", text: "a".repeat(20_001) });
  assert.equal(big.status, 400);
  assert.equal(((await big.json()) as { code: string }).code, "too_long");

  // Unknown pack/action rejected (404).
  assert.equal((await post({ pack: "missing", action: "sql", text: "select 1" })).status, 404);
  assert.equal((await post({ pack: "db", action: "other", text: "select 1" })).status, 404);

  // Format SQL.
  const sqlRes = await post({ pack: "db", action: "sql", text: "select id, title from tasks where id = 1" });
  assert.equal(sqlRes.status, 200);
  assert.deepEqual(await sqlRes.json(), {
    ok: true,
    text: "SELECT\n  id,\n  title\nFROM tasks\nWHERE id = 1",
    changed: true,
  });

  // Format JSON (pretty & compact).
  const jPretty = await post({ pack: "json", action: "json", text: '{"a":1,"b":2}', mode: "pretty" });
  assert.equal(jPretty.status, 200);
  assert.deepEqual(await jPretty.json(), { ok: true, text: '{\n  "a": 1,\n  "b": 2\n}', changed: true });

  const jCompact = await post({ pack: "json", action: "json", text: '{\n  "a": 1\n}', mode: "compact" });
  assert.equal(jCompact.status, 200);
  assert.deepEqual(await jCompact.json(), { ok: true, text: '{"a":1}', changed: true });

  // Invalid JSON returns 400 cleanly.
  const jBad = await post({ pack: "json", action: "json", text: "{oops" });
  assert.equal(jBad.status, 400);
  const badBody = (await jBad.json()) as { ok: boolean; code: string; message: string };
  assert.equal(badBody.ok, false);
  assert.equal(badBody.code, "invalid_json");

  // SQL Runner HTML emits data-assist-format="true" without inline style; client script parses cleanly.
  const htmlRes = await app.request("http://localhost/?q=packs+db+query", { headers: { cookie: "dovre_canary=tok" } });
  const pageHtml = await htmlRes.text();
  assert.match(pageHtml, /data-assist-format="true"/);
  assert.doesNotMatch(pageHtml, /\sstyle="/i);
  assert.doesNotThrow(() => new Function(navigation));
  assert.doesNotMatch(navigation, /\.innerHTML\b/);

  raw.close();
});
