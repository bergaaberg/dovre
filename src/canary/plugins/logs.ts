/** Standalone Logs Analyzer Wasm Plugin (#725): classifier, stack folding, and SSR terminal renderer. */
import { html } from "../../html.ts";
import type { Child } from "../../ui/kit.ts";
import type { SurfaceBlock } from "../blocks.ts";
import type { Plugin } from "../plugin.ts";
import { createWasmBridge } from "../wasm-bridge.ts";

export type LogLevel = "error" | "warn" | "info" | "debug";
export type LogCluster = { count: number; firstLine: number; signature: string };
export type LogEntry = { lineNum: number; level: LogLevel; frames: number; location?: string; text: string };
export type LogAnalysis = {
  totalLines: number;
  errors: number;
  warns: number;
  infos: number;
  uniqueErrors: number;
  topErrors: LogCluster[];
  entries: LogEntry[];
};

export type LogsEngine = {
  analyzeLogs(rawLogs: string, maxEntries?: number): LogAnalysis;
};

export function encodeLogsPayload(rawLogs: string, maxEntries = 200): string {
  const cap = Math.min(500, Math.max(1, Math.floor(maxEntries)));
  return `LOGS\n${cap}\n${rawLogs}`;
}

export function parseLogsOutput(raw: string): LogAnalysis {
  const out: LogAnalysis = { totalLines: 0, errors: 0, warns: 0, infos: 0, uniqueErrors: 0, topErrors: [], entries: [] };
  if (!raw) return out;
  for (const line of raw.split("\n")) {
    if (line.startsWith("SUMMARY\t")) {
      const p = line.split("\t");
      out.totalLines = Number(p[1]) || 0;
      out.errors = Number(p[2]) || 0;
      out.warns = Number(p[3]) || 0;
      out.infos = Number(p[4]) || 0;
      out.uniqueErrors = Number(p[5]) || 0;
    } else if (line.startsWith("TOP\t")) {
      const p = line.split("\t");
      if (p.length >= 4) {
        out.topErrors.push({ count: Number(p[1]) || 0, firstLine: Number(p[2]) || 0, signature: p.slice(3).join("\t") });
      }
    } else if (line.startsWith("ENTRY\t")) {
      let pos = 0;
      const fields: string[] = [];
      for (let i = 0; i < 5; i++) {
        const next = line.indexOf("\t", pos);
        if (next === -1) break;
        fields.push(line.slice(pos, next));
        pos = next + 1;
      }
      if (fields.length < 5) continue;
      const level = (fields[2] === "error" || fields[2] === "warn" || fields[2] === "debug" ? fields[2] : "info") as LogLevel;
      const location = fields[4] || undefined;
      out.entries.push({ lineNum: Number(fields[1]) || 0, level, frames: Number(fields[3]) || 0, ...(location ? { location } : {}), text: line.slice(pos) });
    }
  }
  return out;
}

export function createLogsEngine(module: WebAssembly.Module): LogsEngine {
  const bridge = createWasmBridge(module);
  return {
    analyzeLogs: (raw, maxEntries = 200) => parseLogsOutput(bridge.call(encodeLogsPayload(raw, maxEntries))),
  };
}

export function renderTerminalSurface(block: SurfaceBlock, engine: LogsEngine): Child | undefined {
  if (block.mount !== "terminal") return undefined;
  const parsed = engine.analyzeLogs(block.fallback, 300);
  if (parsed.entries.length === 0) return undefined;
  const propsJson = block.props ? JSON.stringify(block.props) : "{}";
  return html`<div class="cx-surface" data-surface-mount="${block.mount}" data-surface-id="${block.id}" data-surface-props="${propsJson}" data-surface-ssr="true">
    <div class="cx-surface-head">
      <span class="cx-surface-badge">${block.mount}</span>
      <span class="cx-log-stat"><span class="cx-tone-bad">${parsed.errors} err</span> · <span class="cx-tone-warn">${parsed.warns} warn</span> · ${parsed.totalLines} lines</span>
    </div>
    ${parsed.topErrors.length > 0
      ? html`<div class="cx-log-clusters">${parsed.topErrors.slice(0, 3).map((c) =>
          html`<div class="cx-log-cluster"><span class="cx-badge cx-tone-bad">${c.count}×</span><span>${c.signature}</span></div>`,
        )}</div>`
      : ""}
    <div class="cx-surface-body">${parsed.entries.map((entry) =>
      html`<div class="cx-log-line" data-level="${entry.level}"><span class="cx-log-num">${entry.lineNum}</span>${entry.location ? html`<span class="cx-log-loc">${entry.location}</span>` : ""}<span>${entry.text}</span></div>`,
    )}</div>
  </div>`;
}

export function logsPlugin(module: WebAssembly.Module): Plugin {
  const engine = createLogsEngine(module);
  return {
    id: "logs",
    surfaces: { terminal: (block) => renderTerminalSurface(block, engine) },
  };
}
