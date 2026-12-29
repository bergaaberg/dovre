/**
 * Workspace HTML renderer for `#639` composable blocks.
 * Zero `raw()`, zero inline `style="…"`, every link via `href` (`safeUrl()`).
 */
import { html } from "../html.ts";
import { safeUrl } from "../pages/parts.ts";
import type { Child } from "../ui/kit.ts";
import type {
  BarBlock,
  Block,
  ColumnsBlock,
  LeafBlock,
  MetricsBlock,
  PropertiesBlock,
  TableBlock,
  TabsBlock,
  Tone,
} from "./blocks.ts";
import { renderChart } from "./render-chart.ts";
import { renderStream } from "./render-stream.ts";
import { renderSurface } from "./render-surface.ts";
import type { CommandEngine } from "./resolve.ts";
import type { SurfaceRegistry } from "./surface-registry.ts";

export type BlockHref = (command: string, cli?: boolean, source?: string) => string;

function toneClass(tone?: Tone): string {
  return tone && tone !== "neutral" ? `cx-tone-${tone}` : "";
}

function renderMetrics(block: MetricsBlock, href: BlockHref, source: string): Child {
  return html`<div class="cx-metrics" data-group="${block.title ?? ""}">${block.items.map((item) => {
    const tone = item.tone ?? "neutral";
    const inner = html`<small>${item.label}</small><strong class="${toneClass(item.tone)}">${item.value}</strong>${item.note ? html`<small>${item.note}</small>` : ""}`;
    return item.command
      ? html`<a class="cx-metric" data-tone="${tone}" href="${href(item.command, false, source)}">${inner}</a>`
      : html`<div class="cx-metric" data-tone="${tone}">${inner}</div>`;
  })}</div>`;
}

function renderBar(block: BarBlock, href: BlockHref, source: string): Child {
  const total = block.segments.reduce((sum, seg) => sum + seg.value, 0);
  let cursor = 0;
  const rects = total > 0
    ? block.segments.filter((s) => s.value > 0).map((seg) => {
        const x = cursor;
        const w = (seg.value / total) * 100;
        cursor += w;
        return html`<rect x="${x.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="6" class="cx-bar-seg ${toneClass(seg.tone)}"><title>${seg.label}: ${seg.value}</title></rect>`;
      })
    : [];
  const label = block.title ?? "Distribution";
  return html`<div class="cx-bar">
    <svg class="cx-bar-svg" viewBox="0 0 100 6" preserveAspectRatio="none" role="img" aria-label="${label}">${rects}</svg>
    <div class="cx-bar-legend">${block.segments.map((seg) => {
      const pct = total > 0 ? ` (${Math.round((seg.value / total) * 100)}%)` : "";
      const text = html`<span class="${toneClass(seg.tone)}">${seg.label}: ${seg.value}${pct}</span>`;
      return seg.command ? html`<a href="${href(seg.command, false, source)}">${text}</a>` : text;
    })}</div>
  </div>`;
}

function renderTable(block: TableBlock, href: BlockHref, source: string): Child {
  if (block.rows.length === 0) {
    return html`<div class="cx-empty">${block.empty ?? "No items."}</div>`;
  }
  const primaryCol = block.columns.find((c) => c.priority !== "secondary") ?? block.columns[0];
  return html`<div class="cx-table-wrap"><table class="cx-table">
    <thead><tr>${block.columns.map((col) => {
      const cls = [col.align === "right" ? "cx-num" : "", col.priority === "secondary" ? "cx-col-secondary" : ""].filter(Boolean).join(" ");
      return html`<th scope="col"${cls ? html` class="${cls}"` : ""}>${col.label}</th>`;
    })}</tr></thead>
    <tbody>${block.rows.map((row) => html`<tr data-record="${row.id}">${block.columns.map((col) => {
      const val = row.cells[col.key] ?? "";
      const tone = row.tones?.[col.key];
      const nowrap = /^(?:[A-Z]{1,6}-\d{1,9}|\d{4}-\d{2}-\d{2})$/.test(val);
      const cls = [col.align === "right" ? "cx-num" : "", col.priority === "secondary" ? "cx-col-secondary" : "", nowrap ? "cx-nowrap" : ""].filter(Boolean).join(" ");
      const cue = (source === "now" || source === "needs") && col.key === "status" && block.title === "Needs attention"
        ? "request"
        : col.key === "checks" || col.key === "stage" ? "stage" : undefined;
      const cellContent: Child = tone && tone !== "neutral"
        ? html`<span class="cx-badge ${toneClass(tone)}"${cue ? html` data-cue="${cue}"` : ""}>${val}</span>`
        : val;
      const body: Child = col.key === primaryCol.key && row.command
        ? html`<a href="${href(row.command, false, source)}">${cellContent}</a>`
        : cellContent;
      return html`<td${cls ? html` class="${cls}"` : ""}>${body}</td>`;
    })}</tr>`)}</tbody>
  </table></div>`;
}

function renderProperties(block: PropertiesBlock, href: BlockHref, source: string): Child {
  return html`<dl class="cx-props">${block.fields.map((f) => {
    const val: Child = f.mono ? html`<code>${f.value}</code>` : f.value;
    const styled: Child = f.command
      ? html`<a class="${toneClass(f.tone)}" href="${href(f.command, false, source)}">${val}</a>`
      : f.url
        ? html`<a class="${toneClass(f.tone)}" href="${safeUrl(f.url)}" target="_blank" rel="noopener noreferrer">${val} ↗</a>`
      : f.tone && f.tone !== "neutral"
        ? html`<span class="${toneClass(f.tone)}">${val}</span>`
        : val;
    return html`<dt>${f.label}</dt><dd>${styled}</dd>`;
  })}</dl>`;
}

function renderColumns(block: ColumnsBlock, href: BlockHref, source: string): Child {
  return html`<div class="cx-columns">${block.columns.map((group) => html`<div class="cx-col-group">
    <h3>${group.title}</h3>
    ${group.items.length === 0
      ? html`<div class="cx-empty">${group.empty ?? "Empty"}</div>`
      : group.items.map((item) => {
          const inner = html`<strong class="${toneClass(item.tone)}">${item.title}</strong>${item.note ? html`<small>${item.note}</small>` : ""}${item.meta?.length ? html`<div class="cx-meta">${item.meta.map((m) => html`<span>${m}</span>`)}</div>` : ""}`;
          return item.command
            ? html`<a class="cx-card" href="${href(item.command, false, source)}">${inner}</a>`
            : html`<div class="cx-card">${inner}</div>`;
        })}
  </div>`)}</div>`;
}

function renderTabs(block: TabsBlock, href: BlockHref, source: string): Child {
  return html`<nav class="cx-tabs-bar" aria-label="${block.title ?? "Views"}">${block.items.map((item) =>
    html`<a class="cx-tab ${toneClass(item.tone)}" href="${href(item.command, false, source)}"${item.active ? html` aria-current="page"` : ""}><span>${item.label}</span>${item.count !== undefined ? html`<small class="cx-tab-count">${item.count}</small>` : ""}</a>`,
  )}</nav>`;
}

function renderLeaf(block: LeafBlock, href: BlockHref, source: string, engine?: CommandEngine, surfaces?: SurfaceRegistry): Child {
  let body: Child;
  switch (block.kind) {
    case "metrics": body = renderMetrics(block, href, source); break;
    case "bar": body = renderBar(block, href, source); break;
    case "chart": body = renderChart(block); break;
    case "table": body = renderTable(block, href, source); break;
    case "properties": body = renderProperties(block, href, source); break;
    case "columns": body = renderColumns(block, href, source); break;
    case "stream": body = renderStream(block); break;
    case "tabs": body = renderTabs(block, href, source); break;
    case "surface": body = renderSurface(block, engine, surfaces); break;
  }
  // A row of tabs shows what it is; its title names it for a screen reader.
  return block.title && block.kind !== "tabs"
    ? html`<section class="cx-section"><h2>${block.title}</h2>${body}</section>`
    : html`<div class="cx-section">${body}</div>`;
}

/** Render composable `#639` blocks into escaped Workspace HTML. */
export function renderBlocks(blocks: readonly Block[], href: BlockHref, source: string, engine?: CommandEngine, surfaces?: SurfaceRegistry): Child {
  return html`${blocks.map((block) =>
    block.kind === "section"
      ? html`<section class="cx-section"><h2>${block.title}</h2>${block.note ? html`<p>${block.note}</p>` : ""}${block.blocks.map((child) => renderLeaf(child, href, source, engine, surfaces))}</section>`
      : renderLeaf(block, href, source, engine, surfaces),
  )}`;
}
