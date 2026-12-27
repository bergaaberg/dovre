/** D1 / SQLite Explorer Pack & unified dbPlugin (#729, #734). */
import type { D1 } from "../../db.ts";
import { currentViewer } from "../../viewer.ts";
import type { ActionHandler } from "../actions.ts";
import { BLOCK_LIMITS, type Block, type TableRow, type Tone } from "../blocks.ts";
import type { Pack, View } from "../pack.ts";
import type { Plugin } from "../plugin.ts";
import {
  createDbEngine,
  renderSqlSurface,
  type DbEngine,
  type QueryPlanSummary,
  type SqlQueryKind,
} from "./db-engine.ts";
import { createDbAssistHandler, createDbFormatHandler } from "./db-intel.ts";
import {
  buildQueryViewBlocks,
  buildRunViewBlocks,
  createDbActionHandler,
  createDbRunStore,
  dbTabsBlock,
  sqlFilterAction,
  sqlQueryAction,
  type DbRunStore,
} from "./db-runner.ts";
import { createTableEngine, type TableEngine } from "./table.ts";

/** D1 lists its own `_cf_*` tables but refuses every read of them (SQLITE_AUTH), so they are left out with SQLite's. */
const USER_OBJECT = "name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'";
const TABLE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const CONTROL_BIDI_RE = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;
const INLINE_STYLE_RE = /\bstyle\s*=/gi;
const BAD_SCHEME_RE = /\b(javascript|data|vbscript)\s*:/gi;
const FALLBACK_CTRL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;

export type SafeDbQueryResult =
  | {
      ok: true;
      kind: SqlQueryKind;
      sql: string;
      columns: string[];
      rows: Record<string, unknown>[];
      plan: QueryPlanSummary;
      csv?: string;
      blocks: Block[];
    }
  | { ok: false; code: string; message: string };

export function sanitizeCell(value: unknown, maxLen = 120): string {
  let raw: string;
  if (value === null || value === undefined) raw = "NULL";
  else if (typeof value === "string") raw = value;
  else if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    raw = String(value);
  } else {
    try {
      raw = JSON.stringify(value) ?? String(value);
    } catch {
      raw = String(value);
    }
  }
  const cleaned = raw
    .replace(CONTROL_BIDI_RE, " ")
    .replace(/</g, "\u2039")
    .replace(/>/g, "\u203a")
    .replace(INLINE_STYLE_RE, "style:")
    .replace(BAD_SCHEME_RE, "[$1]");
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen - 1) + "\u2026" : cleaned;
}

export function sanitizeSqlFallback(sql: string): string {
  return sql.replace(FALLBACK_CTRL_RE, " ").slice(0, BLOCK_LIMITS.maxSurfaceFallback);
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** A plan's scan count and its colour, or a dash when the plan couldn't be read. */
export function scansOf(plan: QueryPlanSummary): { value: string; tone: Tone } {
  if (plan.unread) return { value: "\u2014", tone: "neutral" };
  return { value: String(plan.scans), tone: plan.scans > 0 ? "bad" : "ok" };
}

export function planTableBlock(plan: QueryPlanSummary): Block {
  const rows: TableRow[] = plan.nodes.slice(0, BLOCK_LIMITS.maxTableRows).map((n, i) => ({
    id: `plan-${i}`,
    cells: {
      step: String(i + 1),
      kind: n.kind,
      detail: sanitizeCell(`${"  ".repeat(n.depth)}${n.detail}`, BLOCK_LIMITS.maxText),
    },
    tones: { kind: n.tone as Tone },
  }));
  return {
    kind: "table",
    title: "EXPLAIN QUERY PLAN",
    columns: [
      { key: "step", label: "#", align: "right", priority: "secondary" },
      { key: "kind", label: "Plan" },
      { key: "detail", label: "Detail" },
    ],
    rows,
    empty: "No query plan steps returned.",
  };
}

export function rowsTableBlock(columns: readonly string[], rows: readonly Record<string, unknown>[], title: string): Block {
  const shownCols = columns.slice(0, BLOCK_LIMITS.maxTableColumns);
  if (shownCols.length === 0) {
    return {
      kind: "table",
      title,
      columns: [{ key: "c0", label: "Result" }],
      rows: [],
      empty: "No rows returned.",
    };
  }
  const tableCols = shownCols.map((col, i) => ({
    key: `c${i}`,
    label: sanitizeCell(col, BLOCK_LIMITS.maxLabel) || `col_${i}`,
  }));
  const tableRows: TableRow[] = rows.slice(0, BLOCK_LIMITS.maxTableRows).map((row, r) => {
    const cells: Record<string, string> = {};
    for (let c = 0; c < shownCols.length; c++) {
      cells[`c${c}`] = sanitizeCell(row[shownCols[c]]);
    }
    return { id: `row-${r}`, cells };
  });
  return { kind: "table", title, columns: tableCols, rows: tableRows, empty: "No rows returned." };
}

export async function runSafeDbQuery(
  db: D1,
  dbEngine: DbEngine,
  rawSql: string,
  opts: { maxRows?: number; tableEngine?: TableEngine; title?: string } = {},
): Promise<SafeDbQueryResult> {
  const guarded = dbEngine.guardSql(rawSql, opts.maxRows ?? 100);
  if (!guarded.ok) return guarded;

  const res = await db.prepare(guarded.sql).all<Record<string, unknown>>();
  const results = res.results ?? [];

  let plan: QueryPlanSummary = { steps: 0, scans: 0, indexes: 0, temps: 0, nodes: [] };
  if (guarded.kind === "select") {
    try {
      const explain = await db
        .prepare("EXPLAIN QUERY PLAN " + guarded.sql)
        .all<{ id?: number; parent?: number; detail?: string }>();
      const steps = (explain.results ?? []).map((r, i) => ({
        id: typeof r.id === "number" ? r.id : i + 1,
        parent: typeof r.parent === "number" ? r.parent : 0,
        detail: typeof r.detail === "string" ? r.detail : "",
      }));
      plan = dbEngine.analyzePlan(steps);
    } catch (err) {
      // Some SQLite/D1 views or restricted statements refuse EXPLAIN QUERY PLAN; still return rows.
      console.error("db query plan failed:", err);
      plan.unread = true;
    }
  }

  const colSet = new Set<string>();
  for (const row of results) {
    for (const key of Object.keys(row)) colSet.add(key);
  }
  const columns = [...colSet];

  let csv: string | undefined;
  if (opts.tableEngine && columns.length > 0) {
    const strRows = results.map((r) => columns.map((c) => sanitizeCell(r[c], 500)));
    csv = opts.tableEngine.queryTable(columns, strRows, { emitCsv: true, safeCsv: true }).csv;
  }

  const blocks: Block[] = [
    {
      kind: "metrics",
      items: [
        { label: "Rows returned", value: String(results.length), tone: results.length > 0 ? "ok" : "neutral" },
        { label: "Columns", value: String(columns.length) },
        { label: "Table scans", ...scansOf(plan) },
        { label: "Index lookups", value: plan.unread ? "\u2014" : String(plan.indexes), tone: plan.indexes > 0 ? "ok" : "neutral" },
      ],
    },
    {
      kind: "surface",
      id: "sql-query",
      mount: "sql",
      title: "Guarded SQL",
      fallback: sanitizeSqlFallback(guarded.sql),
      props: { readonly: true, kind: guarded.kind },
    },
  ];
  if (plan.nodes.length > 0) blocks.push(planTableBlock(plan));
  blocks.push(rowsTableBlock(columns, results, opts.title ?? "Rows"));

  return { ok: true, kind: guarded.kind, sql: guarded.sql, columns, rows: results, plan, ...(csv ? { csv } : {}), blocks };
}

type MasterRow = { name: string; type: string; tbl_name: string; sql: string | null };
type ColumnInfoRow = { name: string; type: string; notnull: number; dflt_value: string | null; pk: number };
type IndexListRow = { name: string; unique: number; origin: string };

export type DbPackOptions = {
  db: D1;
  dbEngine: DbEngine;
  tableEngine?: TableEngine;
  store?: DbRunStore;
  id?: string;
  label?: string;
  shortcut?: string;
};

export function dbPack(opts: DbPackOptions): Pack {
  const id = opts.id ?? "db";
  const label = opts.label ?? "Database";
  const baseCmd = `packs ${id}`;
  const queryCmd = `${baseCmd} query`;
  const tableCmdRe = new RegExp(`^packs ${id} table ([a-zA-Z0-9][a-zA-Z0-9._-]{0,63})$`);
  const runCmdRe = new RegExp(`^packs ${id} run ([a-zA-Z0-9][a-zA-Z0-9-]{0,63})$`);
  const store = opts.store ?? createDbRunStore();

  async function loadOverview(base: View): Promise<{ view: View }> {
    const master = await opts.db
      .prepare(`SELECT name, type, tbl_name, sql FROM sqlite_master WHERE ${USER_OBJECT} ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'view' THEN 1 ELSE 2 END, name`)
      .all<MasterRow>();
    const objs = master.results ?? [];
    const tables = objs.filter((o) => o.type === "table");
    const views = objs.filter((o) => o.type === "view");
    const indexes = objs.filter((o) => o.type === "index");

    const counts = new Map<string, string>();
    await Promise.all(
      tables.slice(0, 25).map(async (tbl) => {
        try {
          const c = await opts.db.prepare(`SELECT COUNT(*) AS n FROM ${quoteIdent(tbl.name)}`).first<{ n: number }>();
          counts.set(tbl.name, String(c?.n ?? 0));
        } catch {
          // One table that can't be counted shows a dash; the rest of the page still loads.
        }
      }),
    );

    const rows: TableRow[] = objs.slice(0, BLOCK_LIMITS.maxTableRows).map((o, i) => ({
      id: `obj-${i}`,
      ...((o.type === "table" || o.type === "view") && TABLE_NAME_RE.test(o.name)
        ? { command: `${baseCmd} table ${o.name}` }
        : {}),
      cells: {
        name: sanitizeCell(o.name, BLOCK_LIMITS.maxLabel),
        type: o.type,
        table: sanitizeCell(o.tbl_name, BLOCK_LIMITS.maxLabel),
        rows: o.type === "table" ? (counts.get(o.name) ?? "\u2014") : "\u2014",
      },
      tones: { type: o.type === "table" ? "accent" : o.type === "index" ? "ok" : "neutral" },
    }));

    const blocks: Block[] = [
      dbTabsBlock(baseCmd, "schema"),
      {
        kind: "metrics",
        items: [
          { label: "Tables", value: String(tables.length), tone: "accent" },
          { label: "Views", value: String(views.length) },
          { label: "Indexes", value: String(indexes.length), tone: indexes.length > 0 ? "ok" : "neutral" },
        ],
      },
      {
        kind: "table",
        title: "Schema objects",
        columns: [
          { key: "name", label: "Name" },
          { key: "type", label: "Type" },
          { key: "table", label: "Target", priority: "secondary" },
          { key: "rows", label: "Rows", align: "right" },
        ],
        rows,
        empty: "No user tables, views, or indexes found.",
      },
    ];
    return {
      view: {
        ...base,
        summary: `${tables.length} tables · ${views.length} views · ${indexes.length} indexes`,
        blocks,
        actions: [sqlQueryAction(id)],
      },
    };
  }

  async function loadQuery(base: View): Promise<{ view: View }> {
    const recent = store.recent(currentViewer());
    return {
      view: {
        ...base,
        title: "SQL Runner",
        summary: `Read-only SQL · ${recent.length} recent`,
        blocks: buildQueryViewBlocks(baseCmd, recent),
        actions: [sqlQueryAction(id)],
      },
    };
  }

  async function loadRun(runId: string, base: View): Promise<{ view: View }> {
    const run = store.get(runId, currentViewer());
    if (!run) {
      return {
        view: {
          ...base,
          title: runId,
          summary: "Query run not found",
          blocks: [
            dbTabsBlock(baseCmd, "query"),
            {
              kind: "properties",
              title: "Not found",
              fields: [{ label: "Run", value: `${sanitizeCell(runId, 64)} was not found for this viewer.`, tone: "bad" }],
            },
          ],
          actions: [sqlQueryAction(id)],
        },
      };
    }
    const filterAction = opts.tableEngine && run.result.columns.length > 0 && run.result.rows.length > 0
      ? sqlFilterAction(id, run)
      : undefined;
    return {
      view: {
        ...base,
        title: `Run ${run.id}`,
        summary: `${run.result.rows.length} rows · ${scansOf(run.result.plan).value} scans`,
        blocks: buildRunViewBlocks(baseCmd, run),
        actions: [
          sqlQueryAction(id, {
            defaultSql: run.sql,
            defaultLimit: String(run.maxRows),
            includeCsv: run.includeCsv,
          }),
          ...(filterAction ? [filterAction] : []),
        ],
      },
    };
  }

  async function loadTable(tableName: string, base: View): Promise<{ view: View }> {
    const obj = await opts.db
      .prepare(`SELECT name, type, tbl_name, sql FROM sqlite_master WHERE name = ? AND type IN ('table', 'view') AND ${USER_OBJECT}`)
      .bind(tableName)
      .first<MasterRow>();

    if (!obj) {
      return {
        view: {
          ...base,
          title: tableName,
          summary: "Object not found",
          blocks: [
            {
              kind: "properties",
              title: "Not found",
              fields: [{ label: "Object", value: `${sanitizeCell(tableName, 80)} does not exist.`, tone: "bad" }],
            },
          ],
        },
      };
    }

    const qName = quoteIdent(obj.name);
    const unread: string[] = [];
    const safeRead = async <T>(what: string, fn: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await fn();
      } catch (err) {
        console.error(`db table(${obj.name}) ${what} failed:`, err);
        unread.push(what);
        return undefined;
      }
    };
    const [colsRes, idxRes, countRow, sample] = await Promise.all([
      safeRead("columns", () => opts.db.prepare(`PRAGMA table_info(${qName})`).all<ColumnInfoRow>()),
      safeRead("indexes", () => opts.db.prepare(`PRAGMA index_list(${qName})`).all<IndexListRow>()),
      safeRead("row count", () => opts.db.prepare(`SELECT COUNT(*) AS n FROM ${qName}`).first<{ n: number }>()),
      safeRead(
        "sample rows",
        () =>
          runSafeDbQuery(opts.db, opts.dbEngine, `SELECT * FROM ${qName}`, {
            maxRows: 50,
            tableEngine: opts.tableEngine,
            title: "Sample rows",
          }),
      ),
    ]);
    if (sample?.ok && sample.plan.unread) unread.push("query plan");
    const cols = colsRes?.results ?? [];
    const idxs = idxRes?.results ?? [];
    const colCount = colsRes ? String(cols.length) : "\u2014";

    const blocks: Block[] = [
      ...(unread.length > 0
        ? [{
            kind: "properties" as const,
            title: "Not up to date",
            fields: [{ label: "Couldn't be read", value: unread.join(", "), tone: "bad" as Tone }],
          }]
        : []),
      {
        kind: "metrics",
        items: [
          { label: "Total rows", value: countRow ? String(countRow.n ?? 0) : "\u2014", tone: "accent" },
          { label: "Columns", value: colCount },
          { label: "Indexes", value: idxRes ? String(idxs.length) : "\u2014", tone: idxs.length > 0 ? "ok" : "neutral" },
        ],
      },
    ];

    if (obj.sql?.trim()) {
      blocks.push({
        kind: "surface",
        id: "table-ddl",
        mount: "sql",
        title: "DDL",
        fallback: sanitizeSqlFallback(obj.sql),
        props: { readonly: true, kind: obj.type },
      });
    }

    blocks.push({
      kind: "table",
      title: "Columns",
      columns: [
        { key: "name", label: "Column" },
        { key: "type", label: "Type" },
        { key: "notnull", label: "Required", priority: "secondary" },
        { key: "pk", label: "PK", priority: "secondary" },
        { key: "dflt", label: "Default", priority: "secondary" },
      ],
      rows: cols.slice(0, BLOCK_LIMITS.maxTableRows).map((c, i) => ({
        id: `col-${i}`,
        cells: {
          name: sanitizeCell(c.name, BLOCK_LIMITS.maxLabel),
          type: sanitizeCell(c.type || "ANY", 40),
          notnull: c.notnull ? "NOT NULL" : "nullable",
          pk: c.pk ? `PK ${c.pk}` : "\u2014",
          dflt: c.dflt_value !== null ? sanitizeCell(c.dflt_value, 60) : "\u2014",
        },
        ...(c.pk ? { tones: { pk: "accent" as Tone } } : {}),
      })),
      empty: colsRes ? "No columns reported." : "The columns couldn't be read.",
    });

    if (idxs.length > 0) {
      blocks.push({
        kind: "table",
        title: "Indexes",
        columns: [
          { key: "name", label: "Index" },
          { key: "unique", label: "Unique" },
          { key: "origin", label: "Origin", priority: "secondary" },
        ],
        rows: idxs.slice(0, BLOCK_LIMITS.maxTableRows).map((idx, i) => ({
          id: `idx-${i}`,
          cells: {
            name: sanitizeCell(idx.name, BLOCK_LIMITS.maxLabel),
            unique: idx.unique ? "unique" : "non-unique",
            origin: sanitizeCell(idx.origin, 16),
          },
        })),
      });
    }

    if (sample?.ok) {
      const planBlock = sample.blocks.find((b) => b.kind === "table" && b.title === "EXPLAIN QUERY PLAN");
      const rowsBlock = sample.blocks.find((b) => b.kind === "table" && b.title === "Sample rows");
      if (planBlock) blocks.push(planBlock);
      if (rowsBlock) blocks.push(rowsBlock);
    }

    return {
      view: {
        ...base,
        title: obj.name,
        summary: `${obj.type} · ${countRow ? countRow.n ?? 0 : "\u2014"} rows · ${colCount} columns`,
        blocks,
        actions: [sqlQueryAction(id, { defaultSql: `SELECT * FROM ${qName} LIMIT 50`, defaultLimit: "50" })],
      },
    };
  }

  return {
    id,
    name: label,
    icon: "db",
    about: "Inspect SQLite / D1 schema, indexes, query plans, and safe read-only samples.",
    entries: [],
    ...(opts.shortcut ? { shortcut: opts.shortcut } : {}),
    defaultClicks: { [`${id}.query`]: "once" },
    surfaces: { sql: (block) => renderSqlSurface(block, opts.dbEngine) },
    assist: createDbAssistHandler(opts.db, opts.dbEngine),
    format: createDbFormatHandler(opts.dbEngine),
    operations: [
      {
        id: `${id}.table`,
        command: `${baseCmd} table`,
        title: "Inspect table",
        summary: "Inspect table DDL, columns, indexes, and sample rows",
        pack: id,
        params: [{ name: "name", kind: "token", help: "Table or view name" }],
      },
      {
        id: `${id}.query_view`,
        command: queryCmd,
        title: "SQL Runner",
        summary: "Run guarded read-only SQL queries and inspect plans or CSV",
        pack: id,
      },
      {
        id: `${id}.run`,
        command: `${baseCmd} run`,
        title: "View query run",
        summary: "Inspect a saved read-only SQL query run",
        pack: id,
        params: [{ name: "id", kind: "id", help: "Query run ID" }],
      },
    ],
    resolveView(command) {
      if (command === queryCmd) {
        return { command, title: "SQL Runner", summary: "Read-only SQL", layout: "list", pack: id, sections: [] };
      }
      const rm = runCmdRe.exec(command);
      if (rm) {
        return { command, title: rm[1], summary: "Saved query run", layout: "detail", pack: id, sections: [] };
      }
      const m = tableCmdRe.exec(command);
      if (!m) return undefined;
      return {
        command,
        title: m[1],
        summary: "SQLite object",
        layout: "detail",
        pack: id,
        sections: [],
      };
    },
    async loadView(command, base) {
      if (command === baseCmd) return loadOverview(base);
      if (command === queryCmd) return loadQuery(base);
      const rm = runCmdRe.exec(command);
      if (rm) return loadRun(rm[1], base);
      const m = tableCmdRe.exec(command);
      if (m) return loadTable(m[1], base);
      return undefined;
    },
  };
}

export type DbPluginOptions = {
  wasm: WebAssembly.Module;
  db?: D1;
  store?: DbRunStore;
  id?: string;
  label?: string;
  shortcut?: string;
  tableWasm?: WebAssembly.Module;
};

export type DbPluginBundle = {
  plugin: Plugin;
  store: DbRunStore;
  handleAction: ActionHandler;
  dbEngine: DbEngine;
  tableEngine?: TableEngine;
};

export function createDbPluginBundle(opts: DbPluginOptions & { db: D1 }): DbPluginBundle {
  const id = opts.id ?? "db";
  const dbEngine = createDbEngine(opts.wasm);
  const tableEngine = opts.tableWasm ? createTableEngine(opts.tableWasm) : undefined;
  const store = opts.store ?? createDbRunStore();
  const handleAction = createDbActionHandler({ db: opts.db, dbEngine, tableEngine, packId: id, store });
  const plugin: Plugin = {
    id,
    surfaces: { sql: (block) => renderSqlSurface(block, dbEngine) },
    packs: () => [
      dbPack({
        db: opts.db,
        dbEngine,
        tableEngine,
        store,
        id,
        label: opts.label,
        shortcut: opts.shortcut,
      }),
    ],
  };
  return { plugin, store, handleAction, dbEngine, ...(tableEngine ? { tableEngine } : {}) };
}

export function dbPlugin(opts: DbPluginOptions): Plugin {
  if (opts.db) return createDbPluginBundle({ ...opts, db: opts.db }).plugin;
  const dbEngine = createDbEngine(opts.wasm);
  return {
    id: opts.id ?? "db",
    surfaces: { sql: (block) => renderSqlSurface(block, dbEngine) },
  };
}
