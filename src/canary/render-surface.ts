/**
 * Host-owned HTML renderer for declarative `SurfaceBlock` mount points (#692, #715).
 * Zero `raw()`, zero inline `style="…"`. When a Rust/Wasm `CommandEngine` is supplied,
 * `markdown` and `diff` surfaces are server-rendered directly from Wasm AST output.
 */
import { html } from "../html.ts";
import { safeUrl } from "../pages/parts.ts";
import type { Child } from "../ui/kit.ts";
import type { SurfaceBlock } from "./blocks.ts";
import type { CommandEngine, MarkdownBlock, MarkdownSpan } from "./resolve.ts";
import type { SurfaceRegistry } from "./surface-registry.ts";

function renderSpan(span: MarkdownSpan): Child {
  switch (span.kind) {
    case "code":
      return html`<code class="cx-md-code">${span.text}</code>`;
    case "strong":
      return html`<strong>${span.text}</strong>`;
    case "em":
      return html`<em>${span.text}</em>`;
    case "link": {
      const href = span.href ? safeUrl(span.href) : "";
      return href
        ? html`<a class="cx-md-link" href="${href}" target="_blank" rel="noopener noreferrer">${span.text}</a>`
        : span.text;
    }
    default:
      return span.text;
  }
}

function renderMarkdownBlock(block: MarkdownBlock): Child {
  switch (block.kind) {
    case "h":
      return html`<h3 class="cx-md-h">${block.spans.map(renderSpan)}</h3>`;
    case "p":
      return html`<p class="cx-md-p">${block.spans.map(renderSpan)}</p>`;
    case "quote":
      return html`<blockquote class="cx-md-quote">${block.spans.map(renderSpan)}</blockquote>`;
    case "code":
      return html`<pre class="cx-md-pre"><code>${block.lines.join("\n")}</code></pre>`;
    case "list": {
      const items = block.items.map((item) => {
        const check = item.checked === "done"
          ? html`<span class="cx-md-check" data-checked="true">☑</span> `
          : item.checked === "todo"
            ? html`<span class="cx-md-check" data-checked="false">☐</span> `
            : "";
        return html`<li>${check}${item.spans.map(renderSpan)}</li>`;
      });
      return block.ordered
        ? html`<ol class="cx-md-list">${items}</ol>`
        : html`<ul class="cx-md-list">${items}</ul>`;
    }
  }
}

export function renderSurface(
  block: SurfaceBlock,
  engine?: CommandEngine,
  surfaces?: SurfaceRegistry,
): Child {
  const custom = surfaces?.render(block, engine);
  if (custom !== undefined) return custom;
  const propsJson = block.props ? JSON.stringify(block.props) : "{}";

  if (engine && typeof engine.parseMarkdown === "function" && block.mount === "markdown") {
    const parsed = engine.parseMarkdown(block.fallback);
    if (parsed.blocks.length > 0) {
      return html`<div class="cx-surface" data-surface-mount="${block.mount}" data-surface-id="${block.id}" data-surface-props="${propsJson}" data-surface-ssr="true">
        <div class="cx-surface-head"><span class="cx-surface-badge">${block.mount}</span></div>
        <div class="cx-md">${parsed.blocks.map(renderMarkdownBlock)}</div>
      </div>`;
    }
  }

  if (engine && typeof engine.parseDiff === "function" && block.mount === "diff") {
    const parsed = engine.parseDiff(block.fallback, 400);
    if (parsed.files.length > 0 || parsed.lines.length > 0) {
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
  }

  if (engine && typeof engine.analyzeLogs === "function" && block.mount === "terminal") {
    const parsed = engine.analyzeLogs(block.fallback, 300);
    if (parsed.entries.length > 0) {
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
  }

  return html`<div class="cx-surface" data-surface-mount="${block.mount}" data-surface-id="${block.id}" data-surface-props="${propsJson}">
    <div class="cx-surface-head"><span class="cx-surface-badge">${block.mount}</span></div>
    <pre class="cx-surface-fallback">${block.fallback}</pre>
  </div>`;
}
