/**
 * Server-rendered SVG chart renderer for `#665` declarative `chart` blocks.
 * Pure `html`` templates: zero `raw()`, zero inline `style="…"`.
 */
import { html } from "../html.ts";
import type { Child } from "../ui/kit.ts";
import type { ChartBlock, Tone } from "./blocks.ts";

const W = 240;
const H = 80;
const PAD_X = 6;
const PAD_Y = 8;

function toneClass(tone?: Tone): string {
  return tone && tone !== "neutral" ? `cx-tone-${tone}` : "";
}

function renderSparkline(block: ChartBlock): Child {
  const all = block.series.flatMap((s) => s.values);
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min || 1;
  const count = block.labels.length;
  const stepX = count > 1 ? (W - PAD_X * 2) / (count - 1) : 0;
  const yOf = (v: number) => H - PAD_Y - ((v - min) / span) * (H - PAD_Y * 2);

  return html`${block.series.map((s) => {
    const pts = s.values.map((v, i) => `${(PAD_X + i * stepX).toFixed(1)},${yOf(v).toFixed(1)}`).join(" ");
    const lastX = PAD_X + (s.values.length - 1) * stepX;
    const lastY = yOf(s.values[s.values.length - 1] ?? min);
    return html`<polyline class="cx-chart-line ${toneClass(s.tone)}" points="${pts}"/><circle class="cx-chart-dot ${toneClass(s.tone)}" cx="${lastX.toFixed(1)}" cy="${lastY.toFixed(1)}" r="2.5"><title>${s.label}: ${s.values[s.values.length - 1] ?? 0}</title></circle>`;
  })}`;
}

function renderColumns(block: ChartBlock): Child {
  const max = Math.max(0, ...block.series.flatMap((s) => s.values)) || 1;
  const n = block.labels.length;
  const m = block.series.length;
  const slotW = (W - PAD_X * 2) / n;
  const groupW = slotW * 0.78;
  const barW = Math.max(2, groupW / m);
  const baseY = H - PAD_Y;
  const chartH = H - PAD_Y * 2;

  return html`${block.labels.map((lbl, i) => {
    const groupX = PAD_X + i * slotW + (slotW - groupW) / 2;
    return block.series.map((s, j) => {
      const val = s.values[i] ?? 0;
      const barH = (val / max) * chartH;
      const x = groupX + j * barW;
      const y = baseY - barH;
      return html`<rect class="cx-chart-bar ${toneClass(s.tone)}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(1, barW - 1).toFixed(1)}" height="${barH.toFixed(1)}"><title>${lbl} · ${s.label}: ${val}</title></rect>`;
    });
  })}`;
}

function renderStacked(block: ChartBlock): Child {
  const totals = block.labels.map((_, i) => block.series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0));
  const max = Math.max(0, ...totals) || 1;
  const n = block.labels.length;
  const slotW = (W - PAD_X * 2) / n;
  const barW = Math.max(3, slotW * 0.68);
  const baseY = H - PAD_Y;
  const chartH = H - PAD_Y * 2;

  return html`${block.labels.map((lbl, i) => {
    const x = PAD_X + i * slotW + (slotW - barW) / 2;
    let yCursor = baseY;
    return block.series.map((s) => {
      const val = s.values[i] ?? 0;
      const segH = (val / max) * chartH;
      yCursor -= segH;
      return html`<rect class="cx-chart-bar ${toneClass(s.tone)}" x="${x.toFixed(1)}" y="${yCursor.toFixed(1)}" width="${barW.toFixed(1)}" height="${segH.toFixed(1)}"><title>${lbl} · ${s.label}: ${val}</title></rect>`;
    });
  })}`;
}

export function renderChart(block: ChartBlock): Child {
  const body = block.variant === "sparkline"
    ? renderSparkline(block)
    : block.variant === "columns"
      ? renderColumns(block)
      : renderStacked(block);
  const unit = block.unit ? ` ${block.unit}` : "";
  const aria = block.title ?? `${block.variant} chart`;
  return html`<div class="cx-chart">
    <svg class="cx-chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${aria}">
      <line class="cx-chart-axis" x1="${PAD_X}" y1="${H - PAD_Y}" x2="${W - PAD_X}" y2="${H - PAD_Y}"/>
      ${body}
    </svg>
    <div class="cx-chart-legend">${block.series.map((s) => {
      const latest = s.values[s.values.length - 1] ?? 0;
      return html`<span class="${toneClass(s.tone)}">${s.label}: ${latest}${unit}</span>`;
    })}</div>
  </div>`;
}
