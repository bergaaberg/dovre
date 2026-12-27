/** Standalone Table/CSV Wasm Plugin (#725): fuzzy filter, scaled i128 numeric sort, safe RFC 4180 CSV. */
import { createWasmBridge } from "../wasm-bridge.ts";

export type TableQueryOptions = {
  sortCol?: string;
  dir?: "asc" | "desc";
  filterCol?: string;
  filterVal?: string;
  query?: string;
  limit?: number;
  emitCsv?: boolean;
  safeCsv?: boolean;
};

export type TableQueryResult = {
  totalRows: number;
  matchedRows: number;
  indices: number[];
  csv?: string;
};

export type TableEngine = {
  queryTable(
    headers: readonly string[],
    rows: readonly (readonly string[])[],
    opts?: TableQueryOptions,
  ): TableQueryResult;
};

function clean(value: string | undefined): string {
  if (!value) return "";
  return value.replace(/[\r\n\t]+/g, " ");
}

export function encodeTablePayload(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  opts: TableQueryOptions = {},
): string {
  const limit = opts.limit && opts.limit > 0 ? Math.floor(opts.limit) : 0;
  const emitCsv = opts.emitCsv ? "1" : "0";
  const safeCsv = opts.safeCsv === false ? "0" : "1";
  const lines = [
    "TABLE",
    `${clean(opts.sortCol)}\t${opts.dir === "desc" ? "desc" : "asc"}\t${clean(opts.filterCol)}\t${clean(opts.filterVal)}\t${clean(opts.query)}\t${limit}\t${emitCsv}\t${safeCsv}`,
    `HDR\t${headers.map(clean).join("\t")}`,
  ];
  for (let i = 0; i < rows.length; i++) {
    lines.push(`ROW\t${i}\t${rows[i].map(clean).join("\t")}`);
  }
  return lines.join("\n");
}

export function parseTableOutput(raw: string): TableQueryResult {
  const out: TableQueryResult = { totalRows: 0, matchedRows: 0, indices: [] };
  if (!raw) return out;
  const csvLines: string[] = [];
  for (const line of raw.split("\n")) {
    if (line.startsWith("META\t")) {
      const p = line.split("\t");
      out.totalRows = Number(p[1]) || 0;
      out.matchedRows = Number(p[2]) || 0;
    } else if (line.startsWith("IDX\t")) {
      const idx = Number(line.slice(4));
      if (Number.isInteger(idx)) out.indices.push(idx);
    } else if (line.startsWith("CSV\t")) {
      csvLines.push(line.slice(4));
    }
  }
  if (csvLines.length > 0) out.csv = csvLines.join("\n");
  return out;
}

export function createTableEngine(module: WebAssembly.Module): TableEngine {
  const bridge = createWasmBridge(module);
  return {
    queryTable: (headers, rows, opts = {}) =>
      parseTableOutput(bridge.call(encodeTablePayload(headers, rows, opts))),
  };
}
