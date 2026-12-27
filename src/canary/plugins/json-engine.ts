/** Standalone JSON/NDJSON Wasm Engine (#745): syntax highlighter, schema drift inferrer, path query & custom "json" SSR surface. */
import { html } from "../../html.ts";
import type { Child } from "../../ui/kit.ts";
import type { SurfaceBlock } from "../blocks.ts";
import { createWasmBridge } from "../wasm-bridge.ts";

export type JsonTokenKind = "key" | "str" | "num" | "bool" | "null" | "punct" | "ws";
export type JsonToken = { kind: JsonTokenKind; text: string };
export type JsonLine = JsonToken[];

export type JsonSchemaField = {
  path: string;
  types: string;
  mixed: boolean;
  seen: number;
  nulls: number;
  sample: string;
};

export type JsonSchemaReport =
  | {
      ok: true;
      format: "json" | "ndjson";
      records: number;
      fieldsCount: number;
      maxDepth: number;
      mixedFields: number;
      parseErrors: number;
      /** The document holds more records or fields than were read. */
      moreRecords: boolean;
      moreFields: boolean;
      fields: JsonSchemaField[];
    }
  | { ok: false; code: string; message: string };

export type JsonQueryMatch = {
  recordIndex: number;
  type: string;
  value: string;
};

export type JsonQueryResult =
  | { ok: true; count: number; truncated: boolean; matches: JsonQueryMatch[] }
  | { ok: false; code: string; message: string };

export type JsonFormatStyle = "pretty" | "compact";
export type JsonFormatResult =
  | { ok: true; format: "json" | "ndjson"; text: string }
  | { ok: false; code: string; message: string };

export type JsonEngine = {
  highlightJson(raw: string): JsonLine[];
  inferSchema(raw: string): JsonSchemaReport;
  queryJson(path: string, raw: string): JsonQueryResult;
  formatJson(raw: string, style?: JsonFormatStyle): JsonFormatResult;
};

const TOKEN_KINDS = new Set<string>(["key", "str", "num", "bool", "null", "punct", "ws"]);

export function encodeJsonHighlightPayload(raw: string): string {
  return `HIGHLIGHT\n${raw}`;
}

export function parseJsonHighlightOutput(raw: string): JsonLine[] {
  if (!raw) return [];
  const lines: JsonLine[] = [[]];
  for (const entry of raw.split("\n")) {
    if (entry === "NL") {
      lines.push([]);
      continue;
    }
    if (!entry.startsWith("TOK\t")) continue;
    const second = entry.indexOf("\t", 4);
    if (second === -1) continue;
    const rawKind = entry.slice(4, second);
    const kind: JsonTokenKind = TOKEN_KINDS.has(rawKind) ? (rawKind as JsonTokenKind) : "str";
    lines[lines.length - 1].push({ kind, text: entry.slice(second + 1) });
  }
  return lines;
}

export function encodeJsonSchemaPayload(raw: string): string {
  return `SCHEMA\n${raw}`;
}

export function parseJsonSchemaOutput(raw: string): JsonSchemaReport {
  if (!raw) return { ok: false, code: "empty", message: "Empty response from json engine." };
  if (raw.startsWith("ERR\t")) {
    const first = raw.indexOf("\t", 4);
    if (first === -1) return { ok: false, code: raw.slice(4), message: "Schema inference failed." };
    return { ok: false, code: raw.slice(4, first), message: raw.slice(first + 1) };
  }
  let format: "json" | "ndjson" = "json";
  let records = 0;
  let fieldsCount = 0;
  let maxDepth = 0;
  let mixedFields = 0;
  let parseErrors = 0;
  let moreRecords = false;
  let moreFields = false;
  let sawSummary = false;
  const fields: JsonSchemaField[] = [];
  for (const line of raw.split("\n")) {
    if (line.startsWith("SUMMARY\t")) {
      const p = line.split("\t");
      sawSummary = true;
      format = p[1] === "ndjson" ? "ndjson" : "json";
      records = Number(p[2]) || 0;
      fieldsCount = Number(p[3]) || 0;
      maxDepth = Number(p[4]) || 0;
      mixedFields = Number(p[5]) || 0;
      parseErrors = Number(p[6]) || 0;
      moreRecords = p[7] === "1";
      moreFields = p[8] === "1";
    } else if (line.startsWith("FIELD\t")) {
      const p = line.split("\t");
      if (p.length < 7) continue;
      fields.push({
        path: p[1] ?? "",
        types: p[2] ?? "",
        mixed: p[3] === "1",
        seen: Number(p[4]) || 0,
        nulls: Number(p[5]) || 0,
        sample: p.slice(6).join("\t"),
      });
    }
  }
  if (!sawSummary) return { ok: false, code: "invalid_response", message: "Missing schema summary." };
  return { ok: true, format, records, fieldsCount, maxDepth, mixedFields, parseErrors, moreRecords, moreFields, fields };
}

export function encodeJsonQueryPayload(path: string, raw: string): string {
  const cleanPath = path.replace(/[\r\n]+/g, " ");
  return `QUERY\n${cleanPath}\n${raw}`;
}

export function parseJsonQueryOutput(raw: string): JsonQueryResult {
  if (!raw) return { ok: false, code: "empty", message: "Empty response from json engine." };
  if (raw.startsWith("ERR\t")) {
    const first = raw.indexOf("\t", 4);
    if (first === -1) return { ok: false, code: raw.slice(4), message: "JSON query failed." };
    return { ok: false, code: raw.slice(4, first), message: raw.slice(first + 1) };
  }
  let count = 0;
  let truncated = false;
  let sawHeader = false;
  const matches: JsonQueryMatch[] = [];
  for (const line of raw.split("\n")) {
    if (line.startsWith("MATCHES\t")) {
      const p = line.split("\t");
      sawHeader = true;
      count = Number(p[1]) || 0;
      truncated = p[2] === "1";
    } else if (line.startsWith("VAL\t")) {
      const p = line.split("\t");
      if (p.length < 4) continue;
      matches.push({
        recordIndex: Number(p[1]) || 0,
        type: p[2] ?? "string",
        value: p.slice(3).join("\t"),
      });
    }
  }
  if (!sawHeader) return { ok: false, code: "invalid_response", message: "Missing query header." };
  return { ok: true, count, truncated, matches };
}

export function encodeJsonFormatPayload(raw: string, style: JsonFormatStyle = "pretty"): string {
  return `FORMAT\n${style === "compact" ? "compact" : "pretty"}\n${raw}`;
}

export function parseJsonFormatOutput(raw: string): JsonFormatResult {
  if (!raw) return { ok: false, code: "empty", message: "Empty response from json engine." };
  if (raw.startsWith("OK\t")) {
    const nl = raw.indexOf("\n");
    const fmtRaw = (nl === -1 ? raw.slice(3) : raw.slice(3, nl)).trim();
    const format: "json" | "ndjson" = fmtRaw === "ndjson" ? "ndjson" : "json";
    return { ok: true, format, text: nl === -1 ? "" : raw.slice(nl + 1) };
  }
  if (raw.startsWith("ERR\t")) {
    const first = raw.indexOf("\t", 4);
    if (first === -1) return { ok: false, code: raw.slice(4), message: "Format failed." };
    return { ok: false, code: raw.slice(4, first), message: raw.slice(first + 1) };
  }
  return { ok: false, code: "invalid_response", message: "Malformed response from json engine." };
}

export function createJsonEngine(module: WebAssembly.Module): JsonEngine {
  const bridge = createWasmBridge(module);
  return {
    highlightJson: (raw) => parseJsonHighlightOutput(bridge.call(encodeJsonHighlightPayload(raw))),
    inferSchema: (raw) => parseJsonSchemaOutput(bridge.call(encodeJsonSchemaPayload(raw))),
    queryJson: (path, raw) => parseJsonQueryOutput(bridge.call(encodeJsonQueryPayload(path, raw))),
    formatJson: (raw, style = "pretty") =>
      parseJsonFormatOutput(bridge.call(encodeJsonFormatPayload(raw, style))),
  };
}

export function renderJsonSurface(block: SurfaceBlock, engine: JsonEngine): Child | undefined {
  if (block.mount !== "json" || !block.fallback.trim()) return undefined;
  const lines = engine.highlightJson(block.fallback);
  if (lines.length === 0) return undefined;
  const propsJson = block.props ? JSON.stringify(block.props) : "{}";
  const formatTag = typeof block.props?.format === "string" ? ` · ${block.props.format}` : "";
  return html`<div class="cx-surface" data-surface-mount="json" data-surface-id="${block.id}" data-surface-props="${propsJson}" data-surface-ssr="true">
    <div class="cx-surface-head">
      <span class="cx-surface-badge">json</span>
      <span class="cx-json-stat">${block.title ? `${block.title} · ` : ""}${lines.length} ${lines.length === 1 ? "line" : "lines"}${formatTag}</span>
    </div>
    <div class="cx-surface-body">
      <div class="cx-json">${lines.map((tokens, i) =>
        html`<div class="cx-json-line"><span class="cx-json-num">${i + 1}</span><span>${tokens.map((t) =>
          t.kind === "ws" ? t.text : html`<span class="cx-json-tok" data-tok="${t.kind}">${t.text}</span>`,
        )}</span></div>`,
      )}</div>
    </div>
  </div>`;
}
