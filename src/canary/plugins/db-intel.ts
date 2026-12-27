/** Cached D1/SQLite schema reader and read-only SQL assist handler (#747). */
import { enrichSql } from "./db-suggestions.ts";
import type { D1 } from "../../db.ts";
import type { PackAssistHandler, PackFormatHandler } from "../pack.ts";
import type { DbEngine, SqlSchemaCatalog, SqlSchemaColumn, SqlSchemaTable } from "./db-engine.ts";

/** Match db.ts: exclude SQLite internal and D1 `_cf_*` tables (SQLITE_AUTH on read). */
const USER_OBJECT = "name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'";
const MAX_SCHEMA_TABLES = 40;
const DEFAULT_CACHE_TTL_MS = 30_000;
/** A schema with something unread is only kept this long, then read again. */
const FAILED_READ_TTL_MS = 2_000;

export const SQL_QUICK_KEYS: readonly string[] = ["*", "=", "!=", "''", "()", ",", "LIMIT 25"];

type MasterObjRow = { name: string; type: string; definition?: string };
type PragmaColRow = { name: string; type: string | null };

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** The engine reads names line by line, so one with a tab or line break would come back changed. */
function insertable(name: unknown): boolean {
  return typeof name === "string" && name.length > 0 && !/[\t\r\n]/.test(name);
}

export type DbSchemaCache = {
  get(): Promise<SqlSchemaCatalog>;
  clear(): void;
};

export function createDbSchemaCache(
  db: D1,
  opts: { ttlMs?: number; now?: () => number } = {},
): DbSchemaCache {
  const ttlMs = opts.ttlMs ?? DEFAULT_CACHE_TTL_MS;
  const now = opts.now ?? Date.now;
  let cached: { schema: SqlSchemaCatalog; at: number; complete: boolean } | undefined;
  let inflight: Promise<SqlSchemaCatalog> | undefined;
  let unread = 0;

  async function safeRead<T>(what: string, fn: () => Promise<T>): Promise<T | undefined> {
    try {
      return await fn();
    } catch (err) {
      unread += 1;
      console.error(`db schema cache ${what} failed:`, err);
      return undefined;
    }
  }

  async function load(): Promise<SqlSchemaCatalog> {
    unread = 0;
    const master = await safeRead("sqlite_master", () =>
      db
        .prepare(
          `SELECT name, type, CASE WHEN type = 'table' THEN substr(sql, 1, 16384) END AS definition FROM sqlite_master WHERE type IN ('table', 'view') AND ${USER_OBJECT} ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name LIMIT ${MAX_SCHEMA_TABLES}`,
        )
        .all<MasterObjRow>(),
    );
    // The last schema that was read beats an empty one.
    if (!master && cached) return cached.schema;
    const tables: SqlSchemaTable[] = (master?.results ?? [])
      .filter((r) => insertable(r.name))
      .map((r) => ({ name: r.name, kind: r.type === "view" ? "view" : "table" }));

    const colLists = await Promise.all(
      tables.map(async (tbl): Promise<SqlSchemaColumn[]> => {
        const res = await safeRead(`table_info(${tbl.name})`, () =>
          db.prepare(`PRAGMA table_info(${quoteIdent(tbl.name)})`).all<PragmaColRow>(),
        );
        return (res?.results ?? [])
          .filter((c) => insertable(c.name))
          .map((c) => ({
            table: tbl.name,
            name: c.name,
            type: typeof c.type === "string" ? c.type : "",
          }));
      }),
    );

    // Only offer bounded literal lists, never arbitrary expressions or view SQL.
    const choices = new Map<string, string[]>();
    for (const { name, definition } of master?.results ?? []) {
      if (!definition || /--|\/\*/.test(definition)) continue;
      for (const [, field, list] of definition.matchAll(/\bCHECK\s*\(\s*(\w+)\s+IN\s*\(([^()]{1,512})\)\s*\)/gi)) {
        const values = list!.split(",").map(v => v.trim());
        if (values.length <= 16 && values.every(v => /^('[\w .-]{1,48}'|-?\d+)$/.test(v))) {
          choices.set(name + "." + field!.toLowerCase(), values);
        }
      }
    }
    const schema = { tables, columns: colLists.flat(), choices };
    return schema;
  }

  return {
    async get() {
      const ts = now();
      if (cached && ts - cached.at < (cached.complete ? ttlMs : Math.min(ttlMs, FAILED_READ_TTL_MS))) return cached.schema;
      if (inflight) return inflight;
      inflight = load()
        .then((schema) => {
          cached = { schema, at: now(), complete: unread === 0 };
          return schema;
        })
        .finally(() => {
          inflight = undefined;
        });
      return inflight;
    },
    clear() {
      cached = undefined;
    },
  };
}

export function createDbAssistHandler(
  db: D1,
  dbEngine: DbEngine,
  opts: { ttlMs?: number; now?: () => number; cache?: DbSchemaCache } = {},
): PackAssistHandler {
  const cache = opts.cache ?? createDbSchemaCache(db, opts);
  return async (input) => {
    if (input.action !== "sql") return undefined;
    const schema = await cache.get();
    const res = dbEngine.completeSql(input.text, input.cursor, schema);
    await enrichSql(db, schema, input.text, res);
    return {
      replaceStart: res.replaceStart,
      replaceEnd: res.replaceEnd,
      context: res.context,
      items: res.items,
      quick: SQL_QUICK_KEYS,
    };
  };
}

export function createDbFormatHandler(dbEngine: DbEngine): PackFormatHandler {
  return (input) => {
    if (input.action !== "sql") return undefined;
    const res = dbEngine.formatSql(input.text);
    return res.ok ? { ok: true, text: res.sql } : res;
  };
}
