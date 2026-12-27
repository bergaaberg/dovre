/** Standalone Unified Diff Wasm Plugin (#725): parser, UTF-16 word marks, and SSR renderer. */
import { html } from "../../html.ts";
import type { Child } from "../../ui/kit.ts";
import type { SurfaceBlock } from "../blocks.ts";
import type { Plugin } from "../plugin.ts";
import { createWasmBridge } from "../wasm-bridge.ts";

export type DiffLineKind = "hunk" | "add" | "del" | "ctx";
export type DiffLine = {
  fileIndex: number;
  kind: DiffLineKind;
  oldLine?: number;
  newLine?: number;
  markStart?: number;
  markEnd?: number;
  text: string;
};
export type DiffFileSummary = {
  path: string;
  added: number;
  removed: number;
  hunks: number;
  binary: boolean;
};
export type ParsedDiff = {
  files: DiffFileSummary[];
  lines: DiffLine[];
  totalAdded: number;
  totalRemoved: number;
  truncated: boolean;
};

export type DiffEngine = {
  parseDiff(rawDiff: string, maxLines?: number): ParsedDiff;
};

export function encodeDiffPayload(rawDiff: string, maxLines = 200): string {
  const cap = Math.min(2000, Math.max(1, Math.floor(maxLines)));
  return `DIFF\n${cap}\n${rawDiff}`;
}

export function parseDiffOutput(raw: string): ParsedDiff {
  const result: ParsedDiff = { files: [], lines: [], totalAdded: 0, totalRemoved: 0, truncated: false };
  if (!raw) return result;
  for (const line of raw.split("\n")) {
    if (line.startsWith("SUMMARY\t")) {
      const p = line.split("\t");
      result.totalAdded = Number(p[2]) || 0;
      result.totalRemoved = Number(p[3]) || 0;
      result.truncated = p[4] === "1";
    } else if (line.startsWith("FILE\t")) {
      const p = line.split("\t");
      result.files.push({
        path: p[2] ?? "",
        added: Number(p[3]) || 0,
        removed: Number(p[4]) || 0,
        hunks: Number(p[5]) || 0,
        binary: p[6] === "1",
      });
    } else if (line.startsWith("LINE\t")) {
      let pos = 0;
      const fields: string[] = [];
      for (let i = 0; i < 7; i++) {
        const next = line.indexOf("\t", pos);
        if (next === -1) break;
        fields.push(line.slice(pos, next));
        pos = next + 1;
      }
      if (fields.length < 7) continue;
      const oldVal = fields[3] ? Number(fields[3]) : undefined;
      const newVal = fields[4] ? Number(fields[4]) : undefined;
      const markStart = fields[5] ? Number(fields[5]) : undefined;
      const markEnd = fields[6] ? Number(fields[6]) : undefined;
      result.lines.push({
        fileIndex: Number(fields[1]) || 0,
        kind: fields[2] as DiffLineKind,
        ...(oldVal !== undefined ? { oldLine: oldVal } : {}),
        ...(newVal !== undefined ? { newLine: newVal } : {}),
        ...(markStart !== undefined && markEnd !== undefined ? { markStart, markEnd } : {}),
        text: line.slice(pos),
      });
    }
  }
  return result;
}

export function createDiffEngine(module: WebAssembly.Module): DiffEngine {
  const bridge = createWasmBridge(module);
  return {
    parseDiff: (raw, maxLines = 200) => parseDiffOutput(bridge.call(encodeDiffPayload(raw, maxLines))),
  };
}

export function renderDiffSurface(block: SurfaceBlock, engine: DiffEngine): Child | undefined {
  if (block.mount !== "diff") return undefined;
  const parsed = engine.parseDiff(block.fallback, 400);
  if (parsed.files.length === 0 && parsed.lines.length === 0) return undefined;
  const propsJson = block.props ? JSON.stringify(block.props) : "{}";
  return html`<div class="cx-surface" data-surface-mount="${block.mount}" data-surface-id="${block.id}" data-surface-props="${propsJson}" data-surface-ssr="true">
    <div class="cx-surface-head">
      <span class="cx-surface-badge">${block.mount}</span>
      <span class="cx-diff-stat"><span class="cx-tone-ok">+${parsed.totalAdded}</span> / <span class="cx-tone-bad">-${parsed.totalRemoved}</span></span>
    </div>
    ${parsed.files.length > 0
      ? html`<div class="cx-diff-files">${parsed.files.map((f) =>
          html`<span class="cx-diff-file">${f.path} ${f.binary ? "(binary)" : html`<span class="cx-tone-ok">+${f.added}</span> <span class="cx-tone-bad">-${f.removed}</span>`}</span>`,
        )}</div>`
      : ""}
    <div class="cx-surface-body">${parsed.lines.map((line) => {
      const content: Child = line.markStart !== undefined && line.markEnd !== undefined && line.markEnd > line.markStart && line.markEnd <= line.text.length
        ? html`${line.text.slice(0, line.markStart)}<mark class="cx-diff-mark">${line.text.slice(line.markStart, line.markEnd)}</mark>${line.text.slice(line.markEnd)}`
        : line.text;
      return html`<div class="cx-diff-line" data-diff="${line.kind}"><span class="cx-diff-num">${line.oldLine ?? ""}</span><span class="cx-diff-num">${line.newLine ?? ""}</span><span>${content}</span></div>`;
    })}</div>
  </div>`;
}

export function diffPlugin(module: WebAssembly.Module): Plugin {
  const engine = createDiffEngine(module);
  return {
    id: "diff",
    surfaces: { diff: (block) => renderDiffSurface(block, engine) },
  };
}
