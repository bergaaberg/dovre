/** Standalone Markdown Wasm Plugin (#725): parser + XSS-safe SSR renderer. */
import { html } from "../../html.ts";
import { safeUrl } from "../../pages/parts.ts";
import type { Child } from "../../ui/kit.ts";
import type { SurfaceBlock } from "../blocks.ts";
import type { PackFormatHandler } from "../pack.ts";
import type { Plugin } from "../plugin.ts";
import { createWasmBridge } from "../wasm-bridge.ts";

export type MarkdownSpanKind = "text" | "code" | "strong" | "em" | "link";
export type MarkdownSpan = { kind: MarkdownSpanKind; text: string; href?: string };
export type MarkdownListItem = { checked: "none" | "todo" | "done"; spans: MarkdownSpan[] };
export type MarkdownBlock =
  | { kind: "h"; level: 1 | 2 | 3; spans: MarkdownSpan[] }
  | { kind: "p" | "quote"; spans: MarkdownSpan[] }
  | { kind: "code"; lang: string; lines: string[] }
  | { kind: "list"; ordered: boolean; items: MarkdownListItem[] };
export type ParsedMarkdown = { blocks: MarkdownBlock[] };

export type MarkdownFormatResult =
  | { ok: true; text: string }
  | { ok: false; code: string; message: string };

export type MarkdownEngine = {
  parseMarkdown(rawMarkdown: string): ParsedMarkdown;
  formatMarkdown(rawMarkdown: string): MarkdownFormatResult;
};

export function encodeMarkdownFormatPayload(rawMarkdown: string): string {
  return `FORMAT\n${rawMarkdown}`;
}

export function parseMarkdownFormatOutput(raw: string): MarkdownFormatResult {
  if (!raw) return { ok: false, code: "empty", message: "Empty response from markdown engine." };
  if (raw.startsWith("OK\n")) {
    return { ok: true, text: raw.slice(3) };
  }
  if (raw.startsWith("ERR\t")) {
    const first = raw.indexOf("\t", 4);
    if (first === -1) return { ok: false, code: raw.slice(4), message: "Format failed." };
    return { ok: false, code: raw.slice(4, first), message: raw.slice(first + 1) };
  }
  return { ok: false, code: "invalid_response", message: "Malformed response from markdown engine." };
}

export function encodeMarkdownPayload(rawMarkdown: string): string {
  return `MARKDOWN\n${rawMarkdown}`;
}

export function parseMarkdownOutput(raw: string): ParsedMarkdown {
  const blocks: MarkdownBlock[] = [];
  if (!raw) return { blocks };
  for (const line of raw.split("\n")) {
    if (line.startsWith("BLK\t")) {
      const p = line.split("\t");
      const kind = p[2];
      const meta = p[3] ?? "";
      if (kind === "h") {
        const level = meta === "1" ? 1 : meta === "2" ? 2 : 3;
        blocks.push({ kind: "h", level, spans: [] });
      } else if (kind === "quote") {
        blocks.push({ kind: "quote", spans: [] });
      } else if (kind === "code") {
        blocks.push({ kind: "code", lang: meta, lines: [] });
      } else if (kind === "list") {
        blocks.push({ kind: "list", ordered: meta === "ol", items: [] });
      } else {
        blocks.push({ kind: "p", spans: [] });
      }
    } else if (line.startsWith("CODE\t")) {
      const secondTab = line.indexOf("\t", 5);
      if (secondTab === -1) continue;
      const idx = Number(line.slice(5, secondTab));
      const blk = blocks[idx];
      if (blk?.kind === "code") blk.lines.push(line.slice(secondTab + 1));
    } else if (line.startsWith("ITEM\t")) {
      const p = line.split("\t");
      const blk = blocks[Number(p[1])];
      if (blk?.kind === "list") {
        const checked = p[3] === "done" ? "done" : p[3] === "todo" ? "todo" : "none";
        blk.items.push({ checked, spans: [] });
      }
    } else if (line.startsWith("SPAN\t")) {
      let pos = 0;
      const fields: string[] = [];
      for (let i = 0; i < 5; i++) {
        const next = line.indexOf("\t", pos);
        if (next === -1) break;
        fields.push(line.slice(pos, next));
        pos = next + 1;
      }
      if (fields.length < 5) continue;
      const blk = blocks[Number(fields[1])];
      if (!blk) continue;
      const span: MarkdownSpan = fields[4]
        ? { kind: fields[3] as MarkdownSpanKind, text: line.slice(pos), href: fields[4] }
        : { kind: fields[3] as MarkdownSpanKind, text: line.slice(pos) };
      if (blk.kind === "list" && fields[2] !== "") {
        blk.items[Number(fields[2])]?.spans.push(span);
      } else if (blk.kind === "h" || blk.kind === "p" || blk.kind === "quote") {
        blk.spans.push(span);
      }
    }
  }
  return { blocks };
}

export function createMarkdownEngine(module: WebAssembly.Module): MarkdownEngine {
  const bridge = createWasmBridge(module);
  return {
    parseMarkdown: (raw) => parseMarkdownOutput(bridge.call(encodeMarkdownPayload(raw))),
    formatMarkdown: (raw) => parseMarkdownFormatOutput(bridge.call(encodeMarkdownFormatPayload(raw))),
  };
}

export function createMarkdownFormatHandler(engine: MarkdownEngine): PackFormatHandler {
  return (input) => {
    if (input.action !== "markdown") return undefined;
    const res = engine.formatMarkdown(input.text);
    return res.ok ? { ok: true, text: res.text } : res;
  };
}

function renderSpan(span: MarkdownSpan): Child {
  switch (span.kind) {
    case "code": return html`<code class="cx-md-code">${span.text}</code>`;
    case "strong": return html`<strong>${span.text}</strong>`;
    case "em": return html`<em>${span.text}</em>`;
    case "link": {
      const href = span.href ? safeUrl(span.href) : "";
      return href ? html`<a class="cx-md-link" href="${href}" target="_blank" rel="noopener noreferrer">${span.text}</a>` : span.text;
    }
    default: return span.text;
  }
}

function renderBlock(block: MarkdownBlock): Child {
  switch (block.kind) {
    case "h": return html`<h3 class="cx-md-h">${block.spans.map(renderSpan)}</h3>`;
    case "p": return html`<p class="cx-md-p">${block.spans.map(renderSpan)}</p>`;
    case "quote": return html`<blockquote class="cx-md-quote">${block.spans.map(renderSpan)}</blockquote>`;
    case "code": return html`<pre class="cx-md-pre"><code>${block.lines.join("\n")}</code></pre>`;
    case "list": {
      const items = block.items.map((item) => {
        const check = item.checked === "done"
          ? html`<span class="cx-md-check" data-checked="true">☑</span> `
          : item.checked === "todo"
            ? html`<span class="cx-md-check" data-checked="false">☐</span> `
            : "";
        return html`<li>${check}${item.spans.map(renderSpan)}</li>`;
      });
      return block.ordered ? html`<ol class="cx-md-list">${items}</ol>` : html`<ul class="cx-md-list">${items}</ul>`;
    }
  }
}

export function renderMarkdownSurface(block: SurfaceBlock, engine: MarkdownEngine): Child | undefined {
  if (block.mount !== "markdown") return undefined;
  const parsed = engine.parseMarkdown(block.fallback);
  if (parsed.blocks.length === 0) return undefined;
  const propsJson = block.props ? JSON.stringify(block.props) : "{}";
  return html`<div class="cx-surface" data-surface-mount="${block.mount}" data-surface-id="${block.id}" data-surface-props="${propsJson}" data-surface-ssr="true">
    <div class="cx-surface-head"><span class="cx-surface-badge">${block.mount}</span></div>
    <div class="cx-md">${parsed.blocks.map(renderBlock)}</div>
  </div>`;
}

export function markdownPlugin(module: WebAssembly.Module): Plugin {
  const engine = createMarkdownEngine(module);
  return {
    id: "markdown",
    surfaces: { markdown: (block) => renderMarkdownSurface(block, engine) },
  };
}
