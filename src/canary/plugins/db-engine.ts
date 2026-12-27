/** Standalone SQL/DB Wasm Engine (#729): read-only guard, syntax highlighter, plan visualizer, and SSR "sql" surface. */
import { html } from "../../html.ts";
import type { Child } from "../../ui/kit.ts";
import type { SurfaceBlock } from "../blocks.ts";
import { createWasmBridge } from "../wasm-bridge.ts";

export type SqlQueryKind = "select" | "explain" | "pragma";
export type GuardedSql =
  | { ok: true; kind: SqlQueryKind; sql: string }
  | { ok: false; code: string; message: string };

export type SqlTokenKind = "kw" | "ident" | "str" | "num" | "op" | "comment" | "ws";
export type SqlToken = { kind: SqlTokenKind; text: string };
export type SqlLine = SqlToken[];

export type QueryPlanInputStep = { id: number; parent: number; detail: string };
export type QueryPlanNode = {
  depth: number;
  tone: "neutral" | "ok" | "warn" | "bad";
  kind: "scan" | "index" | "temp" | "other";
  detail: string;
};
export type QueryPlanSummary = {
  /** The plan couldn't be read, so its zeros are not counts. */
  unread?: boolean;
  steps: number;
  scans: number;
  indexes: number;
  temps: number;
  nodes: QueryPlanNode[];
};

export type SqlSchemaTable = { name: string; kind: "table" | "view" };
export type SqlSchemaColumn = { table: string; name: string; type: string };
export type SqlSchemaCatalog = {
  tables: readonly SqlSchemaTable[];
  columns: readonly SqlSchemaColumn[];
};

export type SqlCompletionKind = "table" | "view" | "col" | "kw" | "fn" | "snippet";
export type SqlCompletionContext = "start" | "table" | "qualified" | "column" | "clause" | "literal";
export type SqlCompletionItem = {
  kind: SqlCompletionKind;
  label: string;
  insert: string;
  detail: string;
};
export type SqlCompletionResult = {
  replaceStart: number;
  replaceEnd: number;
  context: SqlCompletionContext;
  items: SqlCompletionItem[];
};

export type SqlFormatResult =
  | { ok: true; sql: string }
  | { ok: false; code: string; message: string };

export type DbEngine = {
  guardSql(rawSql: string, maxRows?: number): GuardedSql;
  highlightSql(rawSql: string): SqlLine[];
  analyzePlan(steps: readonly QueryPlanInputStep[]): QueryPlanSummary;
  completeSql(rawSql: string, cursorUtf16: number, schema: SqlSchemaCatalog): SqlCompletionResult;
  formatSql(rawSql: string): SqlFormatResult;
};

const TOKEN_KINDS = new Set<string>(["kw", "ident", "str", "num", "op", "comment", "ws"]);
const PLAN_TONES = new Set<string>(["neutral", "ok", "warn", "bad"]);
const PLAN_KINDS = new Set<string>(["scan", "index", "temp", "other"]);
const COMPLETION_KINDS = new Set<string>(["table", "view", "col", "kw", "fn", "snippet"]);
const COMPLETION_CONTEXTS = new Set<string>(["start", "table", "qualified", "column", "clause", "literal"]);

function cleanSingleLine(value: string): string {
  return value.replace(/[\r\n\t]+/g, " ");
}

export function encodeSqlGuardPayload(rawSql: string, maxRows = 100): string {
  const cap = Number.isFinite(maxRows) ? Math.min(500, Math.max(1, Math.floor(maxRows))) : 100;
  return `GUARD\n${cap}\n${rawSql}`;
}

export function parseSqlGuardOutput(raw: string): GuardedSql {
  if (!raw) return { ok: false, code: "empty", message: "Empty response from db engine." };
  if (raw.startsWith("OK\t")) {
    const nl = raw.indexOf("\n");
    const kindRaw = (nl === -1 ? raw.slice(3) : raw.slice(3, nl)).trim();
    const kind: SqlQueryKind =
      kindRaw === "explain" || kindRaw === "pragma" ? kindRaw : "select";
    const sql = nl === -1 ? "" : raw.slice(nl + 1);
    return { ok: true, kind, sql };
  }
  if (raw.startsWith("ERR\t")) {
    const first = raw.indexOf("\t", 4);
    if (first === -1) return { ok: false, code: raw.slice(4), message: "Query rejected." };
    return { ok: false, code: raw.slice(4, first), message: raw.slice(first + 1) };
  }
  return { ok: false, code: "invalid_response", message: "Malformed response from db engine." };
}

export function encodeSqlHighlightPayload(rawSql: string): string {
  return `HIGHLIGHT\n${rawSql}`;
}

export function parseSqlHighlightOutput(raw: string): SqlLine[] {
  if (!raw) return [];
  const lines: SqlLine[] = [[]];
  for (const entry of raw.split("\n")) {
    if (entry === "NL") {
      lines.push([]);
      continue;
    }
    if (!entry.startsWith("TOK\t")) continue;
    const second = entry.indexOf("\t", 4);
    if (second === -1) continue;
    const rawKind = entry.slice(4, second);
    const kind: SqlTokenKind = TOKEN_KINDS.has(rawKind) ? (rawKind as SqlTokenKind) : "ident";
    lines[lines.length - 1].push({ kind, text: entry.slice(second + 1) });
  }
  return lines;
}

export function encodeSqlPlanPayload(steps: readonly QueryPlanInputStep[]): string {
  const lines = ["PLAN"];
  for (const step of steps) {
    lines.push(`STEP\t${Math.trunc(step.id)}\t${Math.trunc(step.parent)}\t${cleanSingleLine(step.detail)}`);
  }
  return lines.join("\n");
}

export function parseSqlPlanOutput(raw: string): QueryPlanSummary {
  const out: QueryPlanSummary = { steps: 0, scans: 0, indexes: 0, temps: 0, nodes: [] };
  if (!raw) return out;
  for (const line of raw.split("\n")) {
    if (line.startsWith("SUMMARY\t")) {
      const p = line.split("\t");
      out.steps = Number(p[1]) || 0;
      out.scans = Number(p[2]) || 0;
      out.indexes = Number(p[3]) || 0;
      out.temps = Number(p[4]) || 0;
    } else if (line.startsWith("NODE\t")) {
      const p = line.split("\t");
      if (p.length < 5) continue;
      const tone = PLAN_TONES.has(p[2]) ? (p[2] as QueryPlanNode["tone"]) : "neutral";
      const kind = PLAN_KINDS.has(p[3]) ? (p[3] as QueryPlanNode["kind"]) : "other";
      out.nodes.push({ depth: Number(p[1]) || 0, tone, kind, detail: p.slice(4).join("\t") });
    }
  }
  return out;
}

export function encodeSqlCompletePayload(
  rawSql: string,
  cursorUtf16: number,
  schema: SqlSchemaCatalog,
): string {
  const cur = Number.isFinite(cursorUtf16)
    ? Math.min(rawSql.length, Math.max(0, Math.floor(cursorUtf16)))
    : rawSql.length;
  const lines = ["COMPLETE", String(cur)];
  for (const t of schema.tables) {
    lines.push(`TBL\t${cleanSingleLine(t.name)}\t${t.kind === "view" ? "view" : "table"}`);
  }
  for (const c of schema.columns) {
    lines.push(`COL\t${cleanSingleLine(c.table)}\t${cleanSingleLine(c.name)}\t${cleanSingleLine(c.type)}`);
  }
  lines.push("---");
  return `${lines.join("\n")}\n${rawSql}`;
}

export function parseSqlCompleteOutput(raw: string): SqlCompletionResult {
  const out: SqlCompletionResult = { replaceStart: 0, replaceEnd: 0, context: "start", items: [] };
  if (!raw) return out;
  for (const line of raw.split("\n")) {
    if (line.startsWith("SPAN\t")) {
      const p = line.split("\t");
      out.replaceStart = Math.max(0, Number(p[1]) || 0);
      out.replaceEnd = Math.max(out.replaceStart, Number(p[2]) || 0);
      const ctx = p[3] ?? "start";
      out.context = COMPLETION_CONTEXTS.has(ctx) ? (ctx as SqlCompletionContext) : "start";
    } else if (line.startsWith("SUG\t")) {
      const p = line.split("\t");
      if (p.length < 4) continue;
      const rawKind = p[1] ?? "kw";
      const kind: SqlCompletionKind = COMPLETION_KINDS.has(rawKind) ? (rawKind as SqlCompletionKind) : "kw";
      out.items.push({
        kind,
        label: p[2] ?? "",
        insert: p[3] ?? "",
        detail: p.slice(4).join("\t"),
      });
    }
  }
  return out;
}

export function encodeSqlFormatPayload(rawSql: string): string {
  return `FORMAT\n${rawSql}`;
}

export function parseSqlFormatOutput(raw: string): SqlFormatResult {
  if (!raw) return { ok: false, code: "empty", message: "Empty response from db engine." };
  if (raw.startsWith("OK\n")) {
    return { ok: true, sql: raw.slice(3) };
  }
  if (raw.startsWith("ERR\t")) {
    const first = raw.indexOf("\t", 4);
    if (first === -1) return { ok: false, code: raw.slice(4), message: "Format failed." };
    return { ok: false, code: raw.slice(4, first), message: raw.slice(first + 1) };
  }
  return { ok: false, code: "invalid_response", message: "Malformed response from db engine." };
}

export function createDbEngine(module: WebAssembly.Module): DbEngine {
  const bridge = createWasmBridge(module);
  return {
    guardSql: (rawSql, maxRows = 100) =>
      parseSqlGuardOutput(bridge.call(encodeSqlGuardPayload(rawSql, maxRows))),
    highlightSql: (rawSql) =>
      parseSqlHighlightOutput(bridge.call(encodeSqlHighlightPayload(rawSql))),
    analyzePlan: (steps) =>
      parseSqlPlanOutput(bridge.call(encodeSqlPlanPayload(steps))),
    completeSql: (rawSql, cursorUtf16, schema) =>
      parseSqlCompleteOutput(bridge.call(encodeSqlCompletePayload(rawSql, cursorUtf16, schema))),
    formatSql: (rawSql) =>
      parseSqlFormatOutput(bridge.call(encodeSqlFormatPayload(rawSql))),
  };
}

export function renderSqlSurface(block: SurfaceBlock, engine: DbEngine): Child | undefined {
  if (block.mount !== "sql" || !block.fallback.trim()) return undefined;
  const lines = engine.highlightSql(block.fallback);
  if (lines.length === 0) return undefined;
  const propsJson = block.props ? JSON.stringify(block.props) : "{}";
  const readonlyBadge = block.props?.readonly === true ? " · read-only" : "";
  return html`<div class="cx-surface" data-surface-mount="${block.mount}" data-surface-id="${block.id}" data-surface-props="${propsJson}" data-surface-ssr="true">
    <div class="cx-surface-head">
      <span class="cx-surface-badge">${block.mount}</span>
      <span class="cx-sql-stat">${block.title ? `${block.title} · ` : ""}${lines.length} ${lines.length === 1 ? "line" : "lines"}${readonlyBadge}</span>
    </div>
    <div class="cx-surface-body">
      <div class="cx-sql">${lines.map((tokens, i) =>
        html`<div class="cx-sql-line"><span class="cx-sql-num">${i + 1}</span><span>${tokens.map((t) =>
          t.kind === "ws" ? t.text : html`<span class="cx-sql-tok" data-tok="${t.kind}">${t.text}</span>`,
        )}</span></div>`,
      )}</div>
    </div>
  </div>`;
}
