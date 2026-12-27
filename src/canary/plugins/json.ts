/** Adapter-agnostic JSON/NDJSON Explorer Pack & unified jsonPlugin (#745). */
import { BLOCK_LIMITS, type Block, type TableRow } from "../blocks.ts";
import type { Pack, PackFormatHandler, View } from "../pack.ts";
import type { Plugin } from "../plugin.ts";
import { sanitizeCell } from "./db.ts";
import {
  createJsonEngine,
  renderJsonSurface,
  type JsonEngine,
} from "./json-engine.ts";

const DOC_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const FALLBACK_CTRL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;

export type JsonDocRef = { name: string; bytes?: number; note?: string };
/** `more` says the source holds documents beyond the ones listed. */
export type JsonListing = { docs: readonly JsonDocRef[]; more: boolean };
export type JsonSource = {
  listDocs(): Promise<readonly JsonDocRef[] | JsonListing>;
  readDoc(name: string): Promise<string | undefined>;
};

export type JsonPackOptions = {
  source: JsonSource;
  jsonEngine: JsonEngine;
  id?: string;
  label?: string;
  shortcut?: string;
};

async function listingOf(source: JsonSource): Promise<JsonListing> {
  const listed = await source.listDocs();
  return "docs" in listed ? listed : { docs: listed, more: false };
}

function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MiB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${n} B`;
}

export function createJsonFormatHandler(jsonEngine: JsonEngine): PackFormatHandler {
  return (input) => {
    if (input.action !== "json") return undefined;
    const style = input.mode === "compact" ? "compact" : "pretty";
    let res = jsonEngine.formatJson(input.text, style);
    // One record per line is what makes it NDJSON.
    if (res.ok && res.format === "ndjson" && style === "pretty") res = jsonEngine.formatJson(input.text, "compact");
    return res.ok ? { ok: true, text: res.text } : res;
  };
}

export function jsonPack(opts: JsonPackOptions): Pack {
  const id = opts.id ?? "json";
  const label = opts.label ?? "JSON";
  const baseCmd = `packs ${id}`;
  const docCmdRe = new RegExp(`^packs ${id} doc ([a-zA-Z0-9][a-zA-Z0-9._-]{0,63})$`);

  async function loadOverview(base: View): Promise<{ view: View }> {
    const listing = await listingOf(opts.source);
    const docs = listing.docs.slice(0, BLOCK_LIMITS.maxTableRows);
    const more = listing.more || docs.length < listing.docs.length;
    const count = `${docs.length}${more ? "+" : ""}`;
    const totalBytes = docs.reduce((sum, d) => sum + (d.bytes ?? 0), 0);
    const rows: TableRow[] = docs.map((d, i) => ({
      id: `doc-${i}`,
      ...(DOC_NAME_RE.test(d.name) ? { command: `${baseCmd} doc ${d.name}` } : {}),
      cells: {
        name: sanitizeCell(d.name, BLOCK_LIMITS.maxLabel),
        size: d.bytes !== undefined ? formatBytes(d.bytes) : "\u2014",
        note: d.note ? sanitizeCell(d.note, 80) : "\u2014",
      },
    }));
    const blocks: Block[] = [
      {
        kind: "metrics",
        items: [
          { label: "Documents", value: count, tone: docs.length > 0 ? "accent" : "neutral" },
          { label: more ? "Size of docs shown" : "Total size", value: totalBytes > 0 ? formatBytes(totalBytes) : "\u2014" },
        ],
      },
      {
        kind: "table",
        title: "Documents",
        columns: [
          { key: "name", label: "Document" },
          { key: "size", label: "Size", align: "right" },
          { key: "note", label: "Note", priority: "secondary" },
        ],
        rows,
        empty: "No JSON documents available.",
      },
    ];
    if (more) {
      blocks.push({
        kind: "properties",
        title: "More documents",
        fields: [
          { label: "Shown", value: docs.length > 0 ? `The first ${docs.length} documents.` : "Too many documents to list." },
          { label: "Open another", value: `${baseCmd} doc NAME.json` },
        ],
      });
    }
    return { view: { ...base, summary: `${count} documents`, blocks } };
  }

  async function loadDoc(name: string, base: View): Promise<{ view: View }> {
    // Read first so documents past the end of a capped listing still open by name.
    const raw = await opts.source.readDoc(name);
    if (raw === undefined) {
      return {
        view: {
          ...base,
          title: name,
          summary: "Document not found",
          blocks: [
            {
              kind: "properties",
              title: "Not found",
              fields: [{ label: "Document", value: `${sanitizeCell(name, 80)} is not available.`, tone: "bad" }],
            },
          ],
        },
      };
    }

    let report: ReturnType<JsonEngine["inferSchema"]> | undefined;
    try {
      report = opts.jsonEngine.inferSchema(raw);
    } catch (err) {
      console.error(`json schema(${name}) failed:`, err);
    }

    const records = report?.ok ? `${report.records}${report.moreRecords ? "+" : ""}` : "";
    const fieldCount = report?.ok ? `${report.fieldsCount}${report.moreFields ? "+" : ""}` : "";
    const blocks: Block[] = [];
    if (report?.ok) {
      blocks.push({
        kind: "metrics",
        items: [
          { label: "Format", value: report.format.toUpperCase(), tone: "accent" },
          { label: "Records", value: records },
          { label: "Inferred fields", value: fieldCount },
          {
            label: "Type drift",
            value: String(report.mixedFields),
            tone: report.mixedFields > 0 ? "warn" : "ok",
          },
          ...(report.parseErrors > 0
            ? [{ label: "Unreadable lines", value: String(report.parseErrors), tone: "bad" as const }]
            : []),
        ],
      });
    }

    let displayRaw = raw;
    if (report?.ok && report.format === "json" && !raw.trim().includes("\n")) {
      try {
        const formatted = opts.jsonEngine.formatJson(raw, "pretty");
        if (formatted.ok) displayRaw = formatted.text;
      } catch (err) {
        console.error(`json format(${name}) failed:`, err);
      }
    }

    const preview = displayRaw.replace(FALLBACK_CTRL_RE, " ").slice(0, BLOCK_LIMITS.maxSurfaceFallback);
    if (preview.trim()) {
      blocks.push({
        kind: "surface",
        id: "json-preview",
        mount: "json",
        title: displayRaw.length > preview.length ? `Payload, first ${preview.length} characters` : "Payload",
        fallback: preview,
        ...(report?.ok ? { props: { format: report.format, records: report.records } } : {}),
      });
    }

    if (report?.ok) {
      blocks.push({
        kind: "table",
        title: "Inferred schema",
        columns: [
          { key: "path", label: "Path" },
          { key: "types", label: "Types" },
          { key: "seen", label: "Seen", align: "right", priority: "secondary" },
          { key: "nulls", label: "Nulls", align: "right", priority: "secondary" },
          { key: "sample", label: "Sample", priority: "secondary" },
        ],
        rows: report.fields.slice(0, BLOCK_LIMITS.maxTableRows).map((f, i) => ({
          id: `fld-${i}`,
          cells: {
            path: sanitizeCell(f.path, BLOCK_LIMITS.maxLabel),
            types: sanitizeCell(f.types, 80),
            seen: String(f.seen),
            nulls: String(f.nulls),
            sample: f.sample ? sanitizeCell(f.sample, 80) : "\u2014",
          },
          ...(f.mixed ? { tones: { types: "warn" as const } } : {}),
        })),
        empty: "No fields inferred.",
      });
    } else if (report && !report.ok) {
      blocks.push({
        kind: "properties",
        title: "Parse error",
        fields: [
          { label: "Code", value: sanitizeCell(report.code, 40), tone: "bad" },
          { label: "Message", value: sanitizeCell(report.message, 160) },
        ],
      });
    }

    if (!report) {
      blocks.push({
        kind: "properties",
        title: "Schema",
        fields: [{ label: "Schema", value: "Couldn't be inferred. The document may be too large.", tone: "bad" }],
      });
    }

    const summary = report?.ok
      ? `${report.format.toUpperCase()} · ${records} records · ${fieldCount} fields`
      : "JSON document";
    return { view: { ...base, title: name, summary, blocks } };
  }

  return {
    id,
    name: label,
    icon: "code",
    about: "Inspect JSON and NDJSON payloads, inferred schemas, type drift, and path queries.",
    entries: [],
    ...(opts.shortcut ? { shortcut: opts.shortcut } : {}),
    surfaces: { json: (block) => renderJsonSurface(block, opts.jsonEngine) },
    format: createJsonFormatHandler(opts.jsonEngine),
    operations: [
      {
        id: `${id}.doc`,
        command: `${baseCmd} doc`,
        title: "Inspect JSON document",
        summary: "Inspect JSON/NDJSON structure, inferred schema, and type drift",
        pack: id,
        params: [{ name: "name", kind: "token", help: "Document name" }],
      },
    ],
    resolveView(command) {
      const m = docCmdRe.exec(command);
      if (!m) return undefined;
      return { command, title: m[1], summary: "JSON document", layout: "detail", pack: id, sections: [] };
    },
    async loadView(command, base) {
      if (command === baseCmd) return loadOverview(base);
      const m = docCmdRe.exec(command);
      if (m) return loadDoc(m[1], base);
      return undefined;
    },
  };
}

export type JsonPluginOptions = {
  wasm: WebAssembly.Module;
  source?: JsonSource;
  id?: string;
  label?: string;
  shortcut?: string;
};

export function jsonPlugin(opts: JsonPluginOptions): Plugin {
  const jsonEngine = createJsonEngine(opts.wasm);
  return {
    id: opts.id ?? "json",
    surfaces: { json: (block) => renderJsonSurface(block, jsonEngine) },
    ...(opts.source
      ? {
          packs: () => [
            jsonPack({
              source: opts.source!,
              jsonEngine,
              id: opts.id,
              label: opts.label,
              shortcut: opts.shortcut,
            }),
          ],
        }
      : {}),
  };
}
