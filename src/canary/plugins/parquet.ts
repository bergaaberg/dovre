/** Adapter-agnostic Parquet Explorer Pack & unified parquetPlugin (#732). */
import { BLOCK_LIMITS, type Block, type TableRow } from "../blocks.ts";
import type { Pack, View } from "../pack.ts";
import type { Plugin } from "../plugin.ts";
import { sanitizeCell } from "./db.ts";
import {
  createParquetEngine,
  renderParquetSurface,
  type ParquetEngine,
} from "./parquet-engine.ts";
import { createTableEngine, type TableEngine } from "./table.ts";

const FILE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const FALLBACK_CTRL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;

export type ParquetFileRef = { name: string; bytes?: number; note?: string };
/** `more` says the source holds files beyond the ones listed. */
export type ParquetListing = { files: readonly ParquetFileRef[]; more: boolean };
export type ParquetSource = {
  listFiles(): Promise<readonly ParquetFileRef[] | ParquetListing>;
  readFile(name: string): Promise<Uint8Array | undefined>;
};

export type ParquetPackOptions = {
  source: ParquetSource;
  parquetEngine: ParquetEngine;
  tableEngine?: TableEngine;
  id?: string;
  label?: string;
  shortcut?: string;
};

function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MiB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${n} B`;
}

async function listingOf(source: ParquetSource): Promise<ParquetListing> {
  const listed = await source.listFiles();
  return "files" in listed ? listed : { files: listed, more: false };
}

function ratioLabel(uncomp: number, comp: number): string {
  if (uncomp <= 0 || comp <= 0) return "1.0×";
  return `${(uncomp / comp).toFixed(1)}×`;
}

export function parquetPack(opts: ParquetPackOptions): Pack {
  const id = opts.id ?? "parquet";
  const label = opts.label ?? "Parquet";
  const baseCmd = `packs ${id}`;
  const fileCmdRe = new RegExp(`^packs ${id} file ([a-zA-Z0-9][a-zA-Z0-9._-]{0,63})$`);

  async function loadOverview(base: View): Promise<{ view: View }> {
    const listing = await listingOf(opts.source);
    const files = listing.files.slice(0, BLOCK_LIMITS.maxTableRows);
    const more = listing.more || files.length < listing.files.length;
    const count = `${files.length}${more ? "+" : ""}`;
    const totalBytes = files.reduce((sum, f) => sum + (f.bytes ?? 0), 0);
    const rows: TableRow[] = files.map((f, i) => ({
      id: `pq-${i}`,
      ...(FILE_NAME_RE.test(f.name) ? { command: `${baseCmd} file ${f.name}` } : {}),
      cells: {
        name: sanitizeCell(f.name, BLOCK_LIMITS.maxLabel),
        size: f.bytes !== undefined ? formatBytes(f.bytes) : "\u2014",
        note: f.note ? sanitizeCell(f.note, 80) : "\u2014",
      },
    }));
    const blocks: Block[] = [
      {
        kind: "metrics",
        items: [
          { label: "Parquet files", value: count, tone: files.length > 0 ? "accent" : "neutral" },
          { label: more ? "Size of files shown" : "Total size", value: totalBytes > 0 ? formatBytes(totalBytes) : "\u2014" },
        ],
      },
      {
        kind: "table",
        title: "Files",
        columns: [
          { key: "name", label: "File" },
          { key: "size", label: "Size", align: "right" },
          { key: "note", label: "Note", priority: "secondary" },
        ],
        rows,
        empty: "No Parquet files available.",
      },
    ];
    if (more) {
      blocks.push({
        kind: "properties",
        title: "More files",
        fields: [
          { label: "Shown", value: files.length > 0 ? `The first ${files.length} files.` : "The folder is too large to list." },
          { label: "Open another", value: `${baseCmd} file NAME.parquet` },
        ],
      });
    }
    return { view: { ...base, summary: `${count} files`, blocks } };
  }

  async function loadFile(name: string, base: View): Promise<{ view: View }> {
    // Read first: a file past the end of the listing still opens by name.
    const bytes = await opts.source.readFile(name);
    if (!bytes && !(await listingOf(opts.source)).files.some((f) => f.name === name)) {
      return {
        view: {
          ...base,
          title: name,
          summary: "File not found",
          blocks: [
            {
              kind: "properties",
              title: "Not found",
              fields: [{ label: "File", value: `${sanitizeCell(name, 80)} is not available.`, tone: "bad" }],
            },
          ],
        },
      };
    }

    if (!bytes) {
      return {
        view: {
          ...base,
          title: name,
          summary: "File unreadable",
          blocks: [
            {
              kind: "properties",
              title: "Unavailable",
              fields: [{ label: "File", value: `Could not read ${sanitizeCell(name, 80)}.`, tone: "bad" }],
            },
          ],
        },
      };
    }

    const inspected = opts.parquetEngine.inspectBytes(bytes);
    if (!inspected.ok) {
      return {
        view: {
          ...base,
          title: name,
          summary: "Invalid Parquet",
          blocks: [
            {
              kind: "properties",
              title: "Inspect error",
              fields: [
                { label: "Code", value: sanitizeCell(inspected.code, 40), tone: "bad" },
                { label: "Message", value: sanitizeCell(inspected.message, 160) },
              ],
            },
          ],
        },
      };
    }

    const { meta, rowGroups, kv, raw } = inspected;
    const blocks: Block[] = [
      {
        kind: "metrics",
        items: [
          { label: "Rows", value: String(meta.numRows), tone: "accent" },
          { label: "Columns", value: String(meta.leafColumns) },
          { label: "Row groups", value: String(meta.rowGroups) },
          { label: "Compression", value: ratioLabel(meta.totalUncompressed, meta.totalCompressed), tone: "ok" },
        ],
      },
      {
        kind: "surface",
        id: "parquet-schema",
        mount: "parquet",
        title: "Schema",
        fallback: raw.replace(FALLBACK_CTRL_RE, " ").slice(0, BLOCK_LIMITS.maxSurfaceFallback),
        props: { full_file: meta.fullFile, version: meta.version },
      },
      {
        kind: "table",
        title: "Row groups",
        columns: [
          { key: "idx", label: "#", align: "right" },
          { key: "rows", label: "Rows", align: "right" },
          { key: "uncomp", label: "Uncompressed", align: "right", priority: "secondary" },
          { key: "comp", label: "Compressed", align: "right" },
          { key: "ratio", label: "Ratio", align: "right", priority: "secondary" },
          { key: "cols", label: "Chunks", align: "right", priority: "secondary" },
        ],
        rows: rowGroups.slice(0, BLOCK_LIMITS.maxTableRows).map((rg) => ({
          id: `rg-${rg.index}`,
          cells: {
            idx: String(rg.index),
            rows: String(rg.numRows),
            uncomp: formatBytes(rg.totalByteSize),
            comp: formatBytes(rg.compressedSize),
            ratio: ratioLabel(rg.totalByteSize, rg.compressedSize),
            cols: String(rg.numColumns),
          },
        })),
        empty: "No row groups.",
      },
    ];

    if (kv.length > 0) {
      blocks.push({
        kind: "table",
        title: "Key-value metadata",
        columns: [
          { key: "key", label: "Key" },
          { key: "value", label: "Value" },
        ],
        rows: kv.slice(0, BLOCK_LIMITS.maxTableRows).map((item, i) => ({
          id: `kv-${i}`,
          cells: {
            key: sanitizeCell(item.key, BLOCK_LIMITS.maxLabel),
            value: sanitizeCell(item.value, BLOCK_LIMITS.maxText),
          },
        })),
      });
    }

    if (meta.fullFile) {
      let sample: ReturnType<ParquetEngine["sampleBytes"]> | undefined;
      try {
        sample = opts.parquetEngine.sampleBytes(bytes, 50);
      } catch (err) {
        console.error(`parquet sample(${name}) failed:`, err);
      }
      if (sample?.ok && sample.headers.length > 0 && sample.rows.length > 0) {
        const shownCols = sample.headers.slice(0, BLOCK_LIMITS.maxTableColumns);
        blocks.push({
          kind: "table",
          title: "Sample rows",
          columns: shownCols.map((h, i) => ({
            key: `c${i}`,
            label: sanitizeCell(h, BLOCK_LIMITS.maxLabel) || `col_${i}`,
          })),
          rows: sample.rows.slice(0, BLOCK_LIMITS.maxTableRows).map((r, ri) => {
            const cells: Record<string, string> = {};
            for (let ci = 0; ci < shownCols.length; ci++) {
              cells[`c${ci}`] = sanitizeCell(r[ci] ?? "");
            }
            return { id: `row-${ri}`, cells };
          }),
        });
        if (opts.tableEngine) {
          try {
            const csv = opts.tableEngine.queryTable(sample.headers, sample.rows, {
              emitCsv: true,
              safeCsv: true,
            }).csv;
            const fallback = csv?.replace(FALLBACK_CTRL_RE, " ").slice(0, BLOCK_LIMITS.maxSurfaceFallback);
            if (fallback?.trim()) {
              blocks.push({
                kind: "surface",
                id: "parquet-csv",
                mount: "terminal",
                title: "Safe CSV",
                fallback,
              });
            }
          } catch (err) {
            console.error(`parquet csv(${name}) failed:`, err);
          }
        }
      }
    }

    return {
      view: {
        ...base,
        title: name,
        summary: `${meta.numRows} rows · ${meta.leafColumns} cols · ${meta.rowGroups} row groups`,
        blocks,
      },
    };
  }

  return {
    id,
    name: label,
    icon: "layers",
    about: "Inspect Parquet schemas, row groups, compression ratios, metadata, and uncompressed samples.",
    entries: [],
    ...(opts.shortcut ? { shortcut: opts.shortcut } : {}),
    surfaces: { parquet: (block) => renderParquetSurface(block, opts.parquetEngine) },
    operations: [
      {
        id: `${id}.file`,
        command: `${baseCmd} file`,
        title: "Inspect Parquet file",
        summary: "Inspect Parquet schema, row groups, compression, and sample rows",
        pack: id,
        params: [{ name: "name", kind: "token", help: "Parquet file name" }],
      },
    ],
    resolveView(command) {
      const m = fileCmdRe.exec(command);
      if (!m) return undefined;
      return { command, title: m[1], summary: "Parquet file", layout: "detail", pack: id, sections: [] };
    },
    async loadView(command, base) {
      if (command === baseCmd) return loadOverview(base);
      const m = fileCmdRe.exec(command);
      if (m) return loadFile(m[1], base);
      return undefined;
    },
  };
}

export type ParquetPluginOptions = {
  wasm: WebAssembly.Module;
  source?: ParquetSource;
  id?: string;
  label?: string;
  shortcut?: string;
  tableWasm?: WebAssembly.Module;
};

export function parquetPlugin(opts: ParquetPluginOptions): Plugin {
  const parquetEngine = createParquetEngine(opts.wasm);
  const tableEngine = opts.tableWasm ? createTableEngine(opts.tableWasm) : undefined;
  return {
    id: opts.id ?? "parquet",
    surfaces: { parquet: (block) => renderParquetSurface(block, parquetEngine) },
    ...(opts.source
      ? {
          packs: () => [
            parquetPack({
              source: opts.source!,
              parquetEngine,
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
