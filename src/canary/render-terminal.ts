/**
 * Terminal renderer for `#639` composable blocks.
 * Assigns sequential `data-number` attributes to every actionable item so
 * keyboard selection (`1`, `2`, ...) matches the displayed reading order.
 */
import { html } from "../html.ts";
import type { Child } from "../ui/kit.ts";
import type { Block, LeafBlock, TableColumn, TableRow } from "./blocks.ts";
import type { BlockHref } from "./render-blocks.ts";

function rowSummary(columns: TableColumn[], row: TableRow): string {
  if (row.summary) return row.summary;
  const primary = columns.filter((c) => c.priority !== "secondary");
  const chosen = primary.length > 0 ? primary : columns;
  return chosen.map((c) => row.cells[c.key]).filter(Boolean).join(" · ") || row.id;
}

export function renderTerminalBlocks(
  blocks: readonly Block[],
  href: BlockHref,
  source: string,
): Child {
  let number = 0;
  const line = (title: string, note: string, command?: string): Child => {
    const label = html`<span>${title}${note ? html`<small>${note}</small>` : ""}</span>`;
    if (!command) return html`<div class="cx-line">${label}</div>`;
    return html`<a class="cx-line" data-number="${++number}" href="${href(command, true, source)}"><b>${number}</b>${label}</a>`;
  };
  const leaf = (block: LeafBlock): Child => {
    switch (block.kind) {
      case "metrics":
        return html`<section>${block.title ? html`<h2>${block.title}</h2>` : ""}${block.items.map((item) =>
          line(`${item.label}: ${item.value}`, item.note ?? "", item.command),
        )}</section>`;
      case "bar": {
        const total = block.segments.reduce((s, seg) => s + seg.value, 0);
        return html`<section>${block.title ? html`<h2>${block.title}</h2>` : ""}${block.segments.map((seg) => {
          const note = total > 0 ? `${seg.value} (${Math.round((seg.value / total) * 100)}%)` : String(seg.value);
          return line(seg.label, note, seg.command);
        })}</section>`;
      }
      case "chart": {
        const unit = block.unit ? ` ${block.unit}` : "";
        return html`<section>${block.title ? html`<h2>${block.title}</h2>` : ""}${block.series.map((s) =>
          line(s.label, `latest ${s.values[s.values.length - 1] ?? 0}${unit} (min ${Math.min(...s.values)}, max ${Math.max(...s.values)})`),
        )}</section>`;
      }
      case "table":
        return html`<section>${block.title ? html`<h2>${block.title}</h2>` : ""}${block.rows.length > 0
          ? block.rows.map((row) => line(rowSummary(block.columns, row), "", row.command))
          : line(block.empty ?? "No items.", "")}</section>`;
      case "properties":
        return html`<section>${block.title ? html`<h2>${block.title}</h2>` : ""}${block.fields.map((f) =>
          line(f.label, f.value, f.command),
        )}</section>`;
      case "columns":
        return html`${block.columns.map((group) => html`<section><h2>${group.title}</h2>${group.items.length > 0
          ? group.items.map((item) => line(item.title, [item.note, ...(item.meta ?? [])].filter(Boolean).join(" · "), item.command))
          : line(group.empty ?? "Empty", "")}</section>`)}`;
      case "stream":
        return html`<section>${block.title ? html`<h2>${block.title}</h2>` : ""}${block.entries.length > 0
          ? block.entries.slice(-8).map((entry) => line(entry.label ?? entry.role, entry.text.replace(/\s+/g, " ").trim()))
          : line(block.empty ?? "No output yet.", "")}</section>`;
      case "tabs":
        return html`<section>${block.title ? html`<h2>${block.title}</h2>` : ""}${block.items.map((item) =>
          line(`${item.active ? "• " : ""}${item.label}`, item.count !== undefined ? String(item.count) : "", item.command),
        )}</section>`;
      case "surface":
        return html`<section>${block.title ? html`<h2>${block.title}</h2>` : ""}<pre class="cx-surface-fallback">${block.fallback}</pre></section>`;
    }
  };
  return html`${blocks.map((block) =>
    block.kind === "section"
      ? html`<section><h2>${block.title}</h2>${block.note ? html`<p>${block.note}</p>` : ""}${block.blocks.map(leaf)}</section>`
      : leaf(block),
  )}`;
}
