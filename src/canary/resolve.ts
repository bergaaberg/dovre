/** Workers receive a precompiled core module. Pack engines attach separately via createWasmBridge. */
import {
  type OperationSpec,
  type ResolveErrorCode,
  type ResolveResult,
  operationsFromRoutes,
  serializeOperations,
} from "./operations.ts";
import {
  type DiffFileSummary,
  type DiffLine,
  type DiffLineKind,
  type ParsedDiff,
  type RankGroup,
  type RankItem,
  type RankOptions,
  type RankedRef,
  type SearchDoc,
  type SearchHit,
  encodeDiffPayload,
  encodeRankPayload,
  encodeSearchPayload,
  parseDiffOutput,
  parseRankOutput,
  parseSearchOutput,
} from "./resolve-codec.ts";
import {
  type LogAnalysis,
  type LogCluster,
  type LogEntry,
  type LogLevel,
  encodeLogsPayload,
  parseLogsOutput,
} from "./resolve-logs.ts";
import {
  type MarkdownBlock,
  type MarkdownListItem,
  type MarkdownSpan,
  type MarkdownSpanKind,
  type ParsedMarkdown,
  encodeMarkdownPayload,
  parseMarkdownOutput,
} from "./resolve-markdown.ts";
import {
  type TableQueryOptions,
  type TableQueryResult,
  encodeTablePayload,
  parseTableOutput,
} from "./resolve-table.ts";
import { createWasmBridge } from "./wasm-bridge.ts";

export type {
  DiffFileSummary,
  DiffLine,
  DiffLineKind,
  LogAnalysis,
  LogCluster,
  LogEntry,
  LogLevel,
  MarkdownBlock,
  MarkdownListItem,
  MarkdownSpan,
  MarkdownSpanKind,
  ParsedDiff,
  ParsedMarkdown,
  RankGroup,
  RankItem,
  RankOptions,
  RankedRef,
  SearchDoc,
  SearchHit,
  TableQueryOptions,
  TableQueryResult,
};

export type CommandEngine = {
  /** Backward-compatible callable signature returning the canonical command string. */
  (routes: string[], input: string): string | undefined;
  resolve(ops: readonly OperationSpec[], input: string): ResolveResult;
  complete(ops: readonly OperationSpec[], prefix: string): string[];
  search(docs: readonly SearchDoc[], query: string, limit?: number): SearchHit[];
  rank(items: readonly RankItem[], opts: RankOptions): RankedRef[];
  parseDiff(rawDiff: string, maxLines?: number): ParsedDiff;
  parseMarkdown(rawMarkdown: string): ParsedMarkdown;
  analyzeLogs(rawLogs: string, maxEntries?: number): LogAnalysis;
  queryTable(headers: readonly string[], rows: readonly (readonly string[])[], opts?: TableQueryOptions): TableQueryResult;
};

const VALID_ERROR_CODES = new Set<string>([
  "empty",
  "too_long",
  "multiline",
  "unknown_command",
  "invalid_arg",
  "write_requires_confirm",
]);

function parseResolveOutput(raw: string, ops: readonly OperationSpec[]): ResolveResult {
  const parts = raw.split("\t");
  if (parts[0] === "OK" && parts.length >= 3) {
    const idx = Number(parts[1]);
    const op = ops[idx];
    const command = parts[2];
    if (!op || !command) {
      return { ok: false, code: "unknown_command", message: "Unknown command. Try dovre help." };
    }
    const args: Record<string, string> = {};
    for (const pair of parts.slice(3)) {
      const eq = pair.indexOf("=");
      if (eq > 0) args[pair.slice(0, eq)] = pair.slice(eq + 1);
    }
    return { ok: true, op, command, args };
  }
  if (parts[0] === "ERR" && parts.length >= 3) {
    const code = VALID_ERROR_CODES.has(parts[1]) ? (parts[1] as ResolveErrorCode) : "unknown_command";
    return { ok: false, code, message: parts.slice(2).join("\t") };
  }
  return { ok: false, code: "unknown_command", message: "Unknown command. Try dovre help." };
}

function parseCompleteOutput(raw: string): string[] {
  if (!raw) return [];
  return raw
    .split("\n")
    .filter((line) => line.startsWith("C\t"))
    .map((line) => line.slice(2));
}

export function resolver(module: WebAssembly.Module): CommandEngine {
  const bridge = createWasmBridge(module);

  const resolve = (ops: readonly OperationSpec[], input: string): ResolveResult => {
    if (input.length > 256) {
      return { ok: false, code: "too_long", message: "Command is too long (max 256 bytes)." };
    }
    if (/[\r\n]/.test(input)) {
      return { ok: false, code: "multiline", message: "Commands must be a single line." };
    }
    return parseResolveOutput(bridge.callLegacy(`RESOLVE\n${input}\n${serializeOperations(ops)}`), ops);
  };

  const complete = (ops: readonly OperationSpec[], prefix: string): string[] => {
    if (prefix.length > 256 || /[\r\n]/.test(prefix)) return [];
    return parseCompleteOutput(bridge.callLegacy(`COMPLETE\n${prefix}\n${serializeOperations(ops)}`));
  };

  const search = (docs: readonly SearchDoc[], query: string, limit = 20): SearchHit[] =>
    parseSearchOutput(bridge.call(encodeSearchPayload(docs, query, limit)));

  const rank = (items: readonly RankItem[], opts: RankOptions): RankedRef[] =>
    parseRankOutput(bridge.call(encodeRankPayload(items, opts)));

  const parseDiff = (rawDiff: string, maxLines = 200): ParsedDiff =>
    parseDiffOutput(bridge.call(encodeDiffPayload(rawDiff, maxLines)));

  const parseMarkdown = (rawMarkdown: string): ParsedMarkdown =>
    parseMarkdownOutput(bridge.call(encodeMarkdownPayload(rawMarkdown)));

  const analyzeLogs = (rawLogs: string, maxEntries = 200): LogAnalysis =>
    parseLogsOutput(bridge.call(encodeLogsPayload(rawLogs, maxEntries)));

  const queryTable = (
    headers: readonly string[],
    rows: readonly (readonly string[])[],
    opts: TableQueryOptions = {},
  ): TableQueryResult =>
    parseTableOutput(bridge.call(encodeTablePayload(headers, rows, opts)));

  const engine = ((routes: string[], input: string): string | undefined => {
    const res = resolve(operationsFromRoutes(routes), input);
    return res.ok ? res.command : undefined;
  }) as CommandEngine;
  engine.resolve = resolve;
  engine.complete = complete;
  engine.search = search;
  engine.rank = rank;
  engine.parseDiff = parseDiff;
  engine.parseMarkdown = parseMarkdown;
  engine.analyzeLogs = analyzeLogs;
  engine.queryTable = queryTable;
  return engine;
}
