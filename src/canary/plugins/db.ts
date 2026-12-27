/** D1 / SQLite Explorer Pack & unified dbPlugin (#729). */
import type { D1 } from "../../db.ts";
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
import { createTableEngine, type TableEngine } from "./table.ts";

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

function sanitizeSqlFallback(sql: string): string {
  return sql.replace(FALLBACK_CTRL_RE, " ").slice(0, BLOCK_LIMITS.maxSurfaceFallback);
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function planTableBlock(plan: QueryPlanSummary): Block {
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

function rowsTableBlock(columns: readonly string[], rows: readonly Record<string, unknown>[], title: string): Block {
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
    const explain = await db
      .prepare("EXPLAIN QUERY PLAN " + guarded.sql)
      .all<{ id?: number; parent?: number; detail?: string }>();
    const steps = (explain.results ?? []).map((r, i) => ({
      id: typeof r.id === "number" ? r.id : i + 1,
      parent: typeof r.parent === "number" ? r.parent : 0,
      detail: typeof r.detail === "string" ? r.detail : "",
    }));
    plan = dbEngine.analyzePlan(steps);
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
        { label: "Table scans", value: String(plan.scans), tone: plan.scans > 0 ? "bad" : "ok" },
        { label: "Index lookups", value: String(plan.indexes), tone: plan.indexes > 0 ? "ok" : "neutral" },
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
  id?: string;
  label?: string;
  shortcut?: string;
};

export function dbPack(opts: DbPackOptions): Pack {
  const id = opts.id ?? "db";
  const label = opts.label ?? "Database";
  const baseCmd = `packs ${id}`;
  const tableCmdRe = new RegExp(`^packs ${id} table ([a-zA-Z0-9][a-zA-Z0-9._-]{0,63})$`);

  async function loadOverview(base: View): Promise<{ view: View }> {
    const master = await opts.db
      .prepare("SELECT name, type, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name")
      .all<MasterRow>();
    const objs = master.results ?? [];
    const tables = objs.filter((o) => o.type === "table");
    const views = objs.filter((o) => o.type === "view");
    const indexes = objs.filter((o) => o.type === "index");

    const counts = new Map<string, string>();
    for (const tbl of tables.slice(0, 25)) {
      const c = await opts.db
        .prepare(`SELECT COUNT(*) AS n FROM ${quoteIdent(tbl.name)}`)
        .first<{ n: number }>();
      counts.set(tbl.name, String(c?.n ?? 0));
    }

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
      },
    };
  }

  async function loadTable(tableName: string, base: View): Promise<{ view: View }> {
    const obj = await opts.db
      .prepare("SELECT name, type, tbl_name, sql FROM sqlite_master WHERE name = ? AND type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'")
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
    const colsRes = await opts.db.prepare(`PRAGMA table_info(${qName})`).all<ColumnInfoRow>();
    const idxRes = await opts.db.prepare(`PRAGMA index_list(${qName})`).all<IndexListRow>();
    const countRow = await opts.db.prepare(`SELECT COUNT(*) AS n FROM ${qName}`).first<{ n: number }>();
    const sample = await runSafeDbQuery(opts.db, opts.dbEngine, `SELECT * FROM ${qName}`, {
      maxRows: 50,
      tableEngine: opts.tableEngine,
      title: "Sample rows",
    });

    const blocks: Block[] = [
      {
        kind: "metrics",
        items: [
          { label: "Total rows", value: String(countRow?.n ?? 0), tone: "accent" },
          { label: "Columns", value: String((colsRes.results ?? []).length) },
          { label: "Indexes", value: String((idxRes.results ?? []).length), tone: (idxRes.results ?? []).length > 0 ? "ok" : "neutral" },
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
      rows: (colsRes.results ?? []).slice(0, BLOCK_LIMITS.maxTableRows).map((c, i) => ({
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
      empty: "No columns reported.",
    });

    if ((idxRes.results ?? []).length > 0) {
      blocks.push({
        kind: "table",
        title: "Indexes",
        columns: [
          { key: "name", label: "Index" },
          { key: "unique", label: "Unique" },
          { key: "origin", label: "Origin", priority: "secondary" },
        ],
        rows: (idxRes.results ?? []).slice(0, BLOCK_LIMITS.maxTableRows).map((idx, i) => ({
          id: `idx-${i}`,
          cells: {
            name: sanitizeCell(idx.name, BLOCK_LIMITS.maxLabel),
            unique: idx.unique ? "unique" : "non-unique",
            origin: sanitizeCell(idx.origin, 16),
          },
        })),
      });
    }

    if (sample.ok) {
      const planBlock = sample.blocks.find((b) => b.kind === "table" && b.title === "EXPLAIN QUERY PLAN");
      const rowsBlock = sample.blocks.find((b) => b.kind === "table" && b.title === "Sample rows");
      if (planBlock) blocks.push(planBlock);
      if (rowsBlock) blocks.push(rowsBlock);
    }

    return {
      view: {
        ...base,
        title: obj.name,
        summary: `${obj.type} · ${countRow?.n ?? 0} rows · ${(colsRes.results ?? []).length} columns`,
        blocks,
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
    surfaces: { sql: (block) => renderSqlSurface(block, opts.dbEngine) },
    operations: [
      {
        id: `${id}.table`,
        command: `${baseCmd} table`,
        title: "Inspect table",
        summary: "Inspect table DDL, columns, indexes, and sample rows",
        pack: id,
        params: [{ name: "name", kind: "token", help: "Table or view name" }],
      },
    ],
    resolveView(command) {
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
      const m = tableCmdRe.exec(command);
      if (m) return loadTable(m[1], base);
      return undefined;
    },
  };
}

export type DbPluginOptions = {
  wasm: WebAssembly.Module;
  db?: D1;
  id?: string;
  label?: string;
  shortcut?: string;
  tableWasm?: WebAssembly.Module;
};

export function dbPlugin(opts: DbPluginOptions): Plugin {
  const dbEngine = createDbEngine(opts.wasm);
  const tableEngine = opts.tableWasm ? createTableEngine(opts.tableWasm) : undefined;
  return {
    id: opts.id ?? "db",
    surfaces: { sql: (block) => renderSqlSurface(block, dbEngine) },
    ...(opts.db
      ? {
          packs: () => [
            dbPack({
              db: opts.db!,
              dbEngine,
              tableEngine,
              id: opts.id,
              label: opts.label,
              shortcut: opts.shortcut,
            }),
          ],
        }
      : {}),
  };
}
