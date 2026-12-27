/** Interactive read-only SQL runner store, 1C action, and blocks for dbPlugin (#734). */
import type { D1 } from "../../db.ts";
import { currentViewer } from "../../viewer.ts";
import type { ActionHandler } from "../actions.ts";
import { BLOCK_LIMITS, type ActionDescriptor, type Block, type TableRow } from "../blocks.ts";
import type { DbEngine } from "./db-engine.ts";
import { runSafeDbQuery, sanitizeCell, type SafeDbQueryResult } from "./db.ts";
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

export function createDbRunStore(maxPerViewer = 20): DbRunStore {
  const cap = Math.max(1, Math.min(100, Math.floor(maxPerViewer)));
  const items: DbRunEntry[] = [];
  let seq = 0;

  return {
    save(entry) {
      seq += 1;
      const owner = normViewer(entry.owner);
      const saved: DbRunEntry = { ...entry, id: `q-${seq}`, ...(owner ? { owner } : {}) };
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
  const op = `${packId}.query`;

  return async (input, descriptor) => {
    if (descriptor.op !== op) {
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

    const owner = normViewer(currentViewer() ?? input.viewer);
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
      scans: String(run.result.plan.scans),
    },
    tones: { scans: run.result.plan.scans > 0 ? "bad" : "ok" },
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
