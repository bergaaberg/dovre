/** Interactive read-only SQL runner store, 1C action, and blocks for dbPlugin (#734). */
import type { D1 } from "../../db.ts";
import { currentViewer } from "../../viewer.ts";
import type { ActionHandler } from "../actions.ts";
import { BLOCK_LIMITS, type ActionDescriptor, type Block, type TableRow } from "../blocks.ts";
import type { DbEngine } from "./db-engine.ts";
import {
  planTableBlock,
  rowsTableBlock,
  runSafeDbQuery,
  sanitizeCell,
  sanitizeSqlFallback,
  scansOf,
  type SafeDbQueryResult,
} from "./db.ts";
import type { TableEngine } from "./table.ts";

export type DbRunEntry = {
  id: string;
  sql: string;
  maxRows: number;
  includeCsv: boolean;
  result: Extract<SafeDbQueryResult, { ok: true }>;
  ranAt: number;
  owner?: string;
};

export type DbRunStore = {
  save(entry: Omit<DbRunEntry, "id">): DbRunEntry;
  get(id: string, viewer?: string): DbRunEntry | undefined;
  recent(viewer?: string, limit?: number): DbRunEntry[];
};

const FALLBACK_CTRL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;
const UNSAFE_DEFAULT_RE = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]|<\/?[a-zA-Z!]|style\s*=|\b(?:javascript|data|vbscript)\s*:/i;

function normViewer(viewer?: string): string | undefined {
  const v = viewer?.trim().toLowerCase();
  return !v || v === "local" ? undefined : v;
}

/**
 * Runs live in one Worker copy's memory. Their ids are random, so a link that reaches another copy
 * finds nothing there instead of that copy's own first query.
 */
export function createDbRunStore(maxPerViewer = 20): DbRunStore {
  const cap = Math.max(1, Math.min(100, Math.floor(maxPerViewer)));
  const items: DbRunEntry[] = [];

  return {
    save(entry) {
      const owner = normViewer(entry.owner);
      const saved: DbRunEntry = { ...entry, id: `q-${crypto.randomUUID().slice(0, 13)}`, ...(owner ? { owner } : {}) };
      items.push(saved);
      let owned = 0;
      for (let i = items.length - 1; i >= 0; i--) {
        if (items[i].owner === owner) {
          owned += 1;
          if (owned > cap) items.splice(i, 1);
        }
      }
      return saved;
    },
    get(id, viewer) {
      const want = normViewer(viewer);
      return items.find((item) => item.id === id && item.owner === want);
    },
    recent(viewer, limit = 8) {
      const want = normViewer(viewer);
      const out: DbRunEntry[] = [];
      for (let i = items.length - 1; i >= 0 && out.length < limit; i--) {
        if (items[i].owner === want) out.push(items[i]);
      }
      return out;
    },
  };
}

function safeDefaultSql(sql?: string): string | undefined {
  if (!sql) return undefined;
  const trimmed = sql.trim();
  if (!trimmed || trimmed.length > BLOCK_LIMITS.maxLabel || /[\r\n]/.test(trimmed)) return undefined;
  if (UNSAFE_DEFAULT_RE.test(trimmed)) return undefined;
  return trimmed;
}

export function sqlQueryAction(
  packId: string,
  opts: { defaultSql?: string; defaultLimit?: string; includeCsv?: boolean } = {},
): ActionDescriptor {
  const defaultSql = safeDefaultSql(opts.defaultSql);
  const allowedLimits = new Set(["25", "50", "100", "250"]);
  const defaultLimit = opts.defaultLimit && allowedLimits.has(opts.defaultLimit) ? opts.defaultLimit : "100";
  return {
    id: "run-sql",
    op: `${packId}.query`,
    label: "Run SQL",
    question: "Run this read-only SQL query?",
    writeKind: `${packId}.query`,
    version: "readonly-v1",
    tone: "accent",
    fields: [
      {
        name: "sql",
        label: "SQL",
        kind: "textarea",
        required: true,
        maxLength: 4000,
        placeholder: "SELECT name, type FROM sqlite_master LIMIT 25",
        assist: { pack: packId, action: "sql", format: true },
        ...(defaultSql ? { defaultValue: defaultSql } : {}),
      },
      {
        name: "limit",
        label: "Max rows",
        kind: "select",
        defaultValue: defaultLimit,
        options: [
          { value: "25", label: "25 rows" },
          { value: "50", label: "50 rows" },
          { value: "100", label: "100 rows" },
          { value: "250", label: "250 rows" },
        ],
      },
      {
        name: "csv",
        label: "Include safe CSV",
        kind: "checkbox",
        defaultValue: opts.includeCsv ? "true" : "false",
      },
    ],
  };
}

export function sqlFilterAction(packId: string, run: DbRunEntry): ActionDescriptor {
  const seen = new Set<string>(["__none__"]);
  const sortOptions = [{ value: "__none__", label: "(original order)" }];
  for (const col of run.result.columns.slice(0, BLOCK_LIMITS.maxTableColumns)) {
    const clean = sanitizeCell(col, BLOCK_LIMITS.maxLabel);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    sortOptions.push({ value: clean, label: clean });
  }
  return {
    id: "filter-sql",
    op: `${packId}.filter`,
    label: "Filter & sort",
    question: "Filter and sort these saved query rows?",
    writeKind: `${packId}.query`,
    version: run.id,
    tone: "neutral",
    fields: [
      {
        name: "query",
        label: "Filter",
        kind: "text",
        placeholder: "Fuzzy filter rows\u2026",
      },
      {
        name: "sort_col",
        label: "Sort by",
        kind: "select",
        defaultValue: "__none__",
        options: sortOptions,
      },
      {
        name: "dir",
        label: "Direction",
        kind: "select",
        defaultValue: "asc",
        options: [
          { value: "asc", label: "Ascending" },
          { value: "desc", label: "Descending" },
        ],
      },
      {
        name: "csv",
        label: "Include safe CSV",
        kind: "checkbox",
        defaultValue: run.includeCsv ? "true" : "false",
      },
    ],
  };
}

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const firstLine = raw.split(/\r?\n/)[0] ?? "Execution failed.";
  return firstLine.replace(FALLBACK_CTRL_RE, " ").slice(0, 160);
}

export function createDbActionHandler(opts: {
  db: D1;
  dbEngine: DbEngine;
  tableEngine?: TableEngine;
  packId?: string;
  store: DbRunStore;
}): ActionHandler {
  const packId = opts.packId ?? "db";
  const queryOp = `${packId}.query`;
  const filterOp = `${packId}.filter`;

  return async (input, descriptor) => {
    const owner = normViewer(currentViewer() ?? input.viewer);

    if (descriptor.op === filterOp) {
      if (!opts.tableEngine) {
        return { ok: false, message: "Filtering requires table.wasm." };
      }
      const source = opts.store.get(descriptor.version, owner);
      if (!source) {
        return { ok: false, message: "Source query run was not found for this viewer." };
      }
      const { columns, rows, plan, sql, kind } = source.result;
      const query = (input.fields.query ?? "").trim();
      const rawSort = input.fields.sort_col ?? "__none__";
      const sortCol = rawSort !== "__none__"
        ? columns.find((c) => sanitizeCell(c, BLOCK_LIMITS.maxLabel) === rawSort)
        : undefined;
      const dir = input.fields.dir === "desc" ? "desc" : "asc";
      const includeCsv = input.fields.csv === "true";

      const strRows = rows.map((r) => columns.map((c) => sanitizeCell(r[c], 500)));
      const filtered = opts.tableEngine.queryTable(columns, strRows, {
        ...(query ? { query } : {}),
        ...(sortCol ? { sortCol, dir } : {}),
        emitCsv: includeCsv,
        safeCsv: true,
      });
      const matchedRows = filtered.indices.map((i) => rows[i]).filter((r): r is Record<string, unknown> => Boolean(r));
      const blocks: Block[] = [
        {
          kind: "metrics",
          items: [
            { label: "Matched rows", value: `${matchedRows.length} / ${rows.length}`, tone: matchedRows.length > 0 ? "ok" : "warn" },
            { label: "Columns", value: String(columns.length) },
            { label: "Table scans", ...scansOf(plan) },
            { label: "Sort", value: sortCol ? `${sanitizeCell(sortCol, 24)} ${dir}` : "original" },
          ],
        },
        {
          kind: "surface",
          id: "sql-query",
          mount: "sql",
          title: "Guarded SQL",
          fallback: sanitizeSqlFallback(sql),
          props: { readonly: true, kind },
        },
      ];
      if (plan.nodes.length > 0) blocks.push(planTableBlock(plan));
      blocks.push(rowsTableBlock(columns, matchedRows, "Filtered rows"));

      const saved = opts.store.save({
        sql,
        maxRows: source.maxRows,
        includeCsv,
        result: {
          ok: true,
          kind,
          sql,
          columns,
          rows: matchedRows,
          plan,
          ...(filtered.csv ? { csv: filtered.csv } : {}),
          blocks,
        },
        ranAt: Date.now(),
        ...(owner ? { owner } : {}),
      });
      const target = encodeURIComponent(`packs ${packId} run ${saved.id}`);
      return {
        ok: true,
        message: `Matched ${matchedRows.length} of ${rows.length} rows.`,
        redirect: `/?q=${target}`,
      };
    }

    if (descriptor.op !== queryOp) {
      return { ok: false, message: "Unsupported database action." };
    }
    const rawSql = input.fields.sql ?? "";
    const parsedLimit = Number(input.fields.limit ?? 100);
    const maxRows = Number.isFinite(parsedLimit) ? Math.min(500, Math.max(1, Math.floor(parsedLimit))) : 100;
    const includeCsv = input.fields.csv === "true";

    let result: SafeDbQueryResult;
    try {
      result = await runSafeDbQuery(opts.db, opts.dbEngine, rawSql, {
        maxRows,
        ...(includeCsv && opts.tableEngine ? { tableEngine: opts.tableEngine } : {}),
      });
    } catch (err) {
      return { ok: false, message: `Query error: ${sanitizeErrorMessage(err)}` };
    }

    if (!result.ok) {
      return { ok: false, message: result.message };
    }

    const saved = opts.store.save({
      sql: result.sql,
      maxRows,
      includeCsv,
      result,
      ranAt: Date.now(),
      ...(owner ? { owner } : {}),
    });

    const target = encodeURIComponent(`packs ${packId} run ${saved.id}`);
    return {
      ok: true,
      message: `Returned ${result.rows.length} ${result.rows.length === 1 ? "row" : "rows"}.`,
      redirect: `/?q=${target}`,
    };
  };
}

export function dbTabsBlock(baseCmd: string, active: "schema" | "query"): Block {
  return {
    kind: "tabs",
    title: "Database views",
    items: [
      { label: "Schema", command: baseCmd, active: active === "schema" },
      { label: "SQL Runner", command: `${baseCmd} query`, active: active === "query" },
    ],
  };
}

export function buildQueryViewBlocks(baseCmd: string, recentRuns: readonly DbRunEntry[]): Block[] {
  const rows: TableRow[] = recentRuns.map((run) => ({
    id: run.id,
    command: `${baseCmd} run ${run.id}`,
    cells: {
      id: run.id,
      sql: sanitizeCell(run.sql, 100),
      rows: String(run.result.rows.length),
      scans: scansOf(run.result.plan).value,
    },
    tones: { scans: scansOf(run.result.plan).tone },
  }));
  return [
    dbTabsBlock(baseCmd, "query"),
    {
      kind: "table",
      title: "Recent queries",
      columns: [
        { key: "id", label: "Run" },
        { key: "sql", label: "SQL" },
        { key: "rows", label: "Rows", align: "right" },
        { key: "scans", label: "Scans", align: "right", priority: "secondary" },
      ],
      rows,
      empty: "No read-only queries run yet. Submit one below.",
    },
  ];
}

export function buildRunViewBlocks(baseCmd: string, run: DbRunEntry): Block[] {
  const blocks: Block[] = [dbTabsBlock(baseCmd, "query"), ...run.result.blocks];
  if (run.includeCsv && run.result.csv) {
    const fallback = run.result.csv.replace(FALLBACK_CTRL_RE, " ").slice(0, BLOCK_LIMITS.maxSurfaceFallback);
    if (fallback.trim()) {
      blocks.push({
        kind: "surface",
        id: "sql-csv",
        mount: "terminal",
        title: "Safe CSV",
        fallback,
      });
    }
  }
  return blocks;
}
