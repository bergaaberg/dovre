/** Standalone Parquet Wasm Engine (#732): Thrift Compact footer inspector, uncompressed sampler, and custom "parquet" SSR surface. */
import { html } from "../../html.ts";
import type { Child } from "../../ui/kit.ts";
import type { SurfaceBlock } from "../blocks.ts";
import { createWasmBridge } from "../wasm-bridge.ts";

export type ParquetMeta = {
  version: number;
  numRows: number;
  rowGroups: number;
  leafColumns: number;
  totalUncompressed: number;
  totalCompressed: number;
  fullFile: boolean;
  createdBy: string;
};

export type ParquetColumn = {
  depth: number;
  name: string;
  physicalType: string;
  logicalType: string;
  repetition: string;
  codec: string;
  compressedBytes: number;
  uncompressedBytes: number;
  nullCount?: number;
};

export type ParquetRowGroup = {
  index: number;
  numRows: number;
  totalByteSize: number;
  compressedSize: number;
  numColumns: number;
};

export type ParquetKv = { key: string; value: string };

export type ParquetInspection =
  | {
      ok: true;
      raw: string;
      meta: ParquetMeta;
      columns: ParquetColumn[];
      rowGroups: ParquetRowGroup[];
      kv: ParquetKv[];
    }
  | { ok: false; code: string; message: string };

export type ParquetSample =
  | { ok: true; headers: string[]; skipped: { column: string; reason: string }[]; rows: string[][] }
  | { ok: false; code: string; message: string };

export type ParquetEngine = {
  inspectBase64(base64: string): ParquetInspection;
  inspectBytes(bytes: Uint8Array): ParquetInspection;
  sampleBase64(base64: string, maxRows?: number): ParquetSample;
  sampleBytes(bytes: Uint8Array, maxRows?: number): ParquetSample;
};

export function bytesToBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function encodeParquetInspectPayload(base64: string): string {
  return `INSPECT\n${base64}`;
}

export function encodeParquetSamplePayload(base64: string, maxRows = 25): string {
  const cap = Number.isFinite(maxRows) ? Math.min(200, Math.max(1, Math.floor(maxRows))) : 25;
  return `SAMPLE\n${cap}\n${base64}`;
}

export function parseParquetInspectOutput(raw: string): ParquetInspection {
  if (!raw) return { ok: false, code: "empty", message: "Empty response from parquet engine." };
  if (raw.startsWith("ERR\t")) {
    const first = raw.indexOf("\t", 4);
    if (first === -1) return { ok: false, code: raw.slice(4), message: "Parquet inspect failed." };
    return { ok: false, code: raw.slice(4, first), message: raw.slice(first + 1) };
  }
  let meta: ParquetMeta | undefined;
  const columns: ParquetColumn[] = [];
  const rowGroups: ParquetRowGroup[] = [];
  const kv: ParquetKv[] = [];
  for (const line of raw.split("\n")) {
    if (line.startsWith("META\t")) {
      const p = line.split("\t");
      meta = {
        version: Number(p[1]) || 1,
        numRows: Number(p[2]) || 0,
        rowGroups: Number(p[3]) || 0,
        leafColumns: Number(p[4]) || 0,
        totalUncompressed: Number(p[5]) || 0,
        totalCompressed: Number(p[6]) || 0,
        fullFile: p[7] === "1",
        createdBy: p.slice(8).join("\t"),
      };
    } else if (line.startsWith("COL\t")) {
      const p = line.split("\t");
      columns.push({
        depth: Number(p[1]) || 0,
        name: p[2] ?? "",
        physicalType: p[3] ?? "",
        logicalType: p[4] ?? "",
        repetition: p[5] ?? "REQUIRED",
        codec: p[6] ?? "",
        compressedBytes: Number(p[7]) || 0,
        uncompressedBytes: Number(p[8]) || 0,
        ...(p[9] !== undefined && p[9] !== "" ? { nullCount: Number(p[9]) } : {}),
      });
    } else if (line.startsWith("RG\t")) {
      const p = line.split("\t");
      rowGroups.push({
        index: Number(p[1]) || 0,
        numRows: Number(p[2]) || 0,
        totalByteSize: Number(p[3]) || 0,
        compressedSize: Number(p[4]) || 0,
        numColumns: Number(p[5]) || 0,
      });
    } else if (line.startsWith("KV\t")) {
      const p = line.split("\t");
      kv.push({ key: p[1] ?? "", value: p.slice(2).join("\t") });
    }
  }
  if (!meta) return { ok: false, code: "invalid_response", message: "Missing Parquet metadata header." };
  return { ok: true, raw, meta, columns, rowGroups, kv };
}

export function parseParquetSampleOutput(raw: string): ParquetSample {
  if (!raw) return { ok: false, code: "empty", message: "Empty response from parquet engine." };
  if (raw.startsWith("ERR\t")) {
    const first = raw.indexOf("\t", 4);
    if (first === -1) return { ok: false, code: raw.slice(4), message: "Parquet sample failed." };
    return { ok: false, code: raw.slice(4, first), message: raw.slice(first + 1) };
  }
  let headers: string[] = [];
  const skipped: { column: string; reason: string }[] = [];
  const rows: string[][] = [];
  for (const line of raw.split("\n")) {
    if (line.startsWith("HDR\t")) headers = line.slice(4).split("\t");
    else if (line.startsWith("SKIP\t")) {
      const p = line.split("\t");
      skipped.push({ column: p[1] ?? "", reason: p.slice(2).join("\t") });
    } else if (line.startsWith("ROW\t")) {
      rows.push(line.slice(4).split("\t"));
    }
  }
  return { ok: true, headers, skipped, rows };
}

export function createParquetEngine(module: WebAssembly.Module): ParquetEngine {
  const bridge = createWasmBridge(module);
  return {
    inspectBase64: (b64) => parseParquetInspectOutput(bridge.call(encodeParquetInspectPayload(b64))),
    inspectBytes: (bytes) => parseParquetInspectOutput(bridge.call(encodeParquetInspectPayload(bytesToBase64(bytes)))),
    sampleBase64: (b64, maxRows = 25) => parseParquetSampleOutput(bridge.call(encodeParquetSamplePayload(b64, maxRows))),
    sampleBytes: (bytes, maxRows = 25) => parseParquetSampleOutput(bridge.call(encodeParquetSamplePayload(bytesToBase64(bytes), maxRows))),
  };
}

function formatRatio(uncompressed: number, compressed: number): string {
  if (compressed <= 0 || uncompressed <= 0) return "1.0×";
  return `${(uncompressed / compressed).toFixed(1)}×`;
}

export function renderParquetSurface(block: SurfaceBlock, engine: ParquetEngine): Child | undefined {
  if (block.mount !== "parquet" || !block.fallback.trim()) return undefined;
  const parsed = block.fallback.startsWith("b64:")
    ? engine.inspectBase64(block.fallback.slice(4))
    : block.fallback.startsWith("META\t")
      ? parseParquetInspectOutput(block.fallback)
      : undefined;
  if (!parsed?.ok) return undefined;
  const { meta, columns } = parsed;
  const propsJson = block.props ? JSON.stringify(block.props) : "{}";
  const ratio = formatRatio(meta.totalUncompressed, meta.totalCompressed);
  return html`<div class="cx-surface" data-surface-mount="parquet" data-surface-id="${block.id}" data-surface-props="${propsJson}" data-surface-ssr="true">
    <div class="cx-surface-head">
      <span class="cx-surface-badge">parquet</span>
      <span class="cx-pq-stat">${meta.numRows} rows · ${meta.leafColumns} cols · ${meta.rowGroups} row groups · ${ratio}</span>
    </div>
    <div class="cx-surface-body">
      <div class="cx-pq-schema">${columns.map((col) => {
        const isGroup = col.physicalType === "GROUP";
        const typeLabel = col.logicalType ? `${col.physicalType} (${col.logicalType})` : col.physicalType;
        const metaParts = [col.repetition];
        if (!isGroup && col.codec) metaParts.push(col.codec);
        if (!isGroup && col.nullCount !== undefined) metaParts.push(`${col.nullCount} nulls`);
        if (!isGroup && col.compressedBytes > 0) metaParts.push(`${col.compressedBytes} B`);
        return html`<div class="cx-pq-col"><span class="cx-pq-name">${"  ".repeat(col.depth)}${col.name}</span><span class="cx-pq-type" data-kind="${isGroup ? "group" : "leaf"}">${typeLabel}</span><span class="cx-pq-meta">${metaParts.join(" · ")}</span></div>`;
      })}</div>
    </div>
  </div>`;
}
