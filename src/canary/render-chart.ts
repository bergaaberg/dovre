/**
 * Server-rendered SVG chart renderer for `#665` declarative `chart` blocks.
 * The plot stretches to its box, so everything with text in it (scale, dates, legend) is HTML
 * around the SVG. Pure `html`` templates: zero `raw()`, zero inline `style="…"`.
 */
import { html } from "../html.ts";
import type { Child } from "../ui/kit.ts";
import type { ChartBlock, Tone } from "./blocks.ts";

const W = 600;
const H = 120;
const PAD_X = 6;
const PAD_Y = 6;
const BASE = H - PAD_Y;
const PLOT = H - PAD_Y * 2;

/** A neutral series is a quiet grey, so it can stand beside the accent one. */
function toneClass(tone?: Tone): string {
  return tone ? `cx-tone-${tone}` : "";
}

const number = (n: number) => new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 }).format(n);

type Scale = { min: number; max: number; y: (v: number) => number };

/** From zero, so a line's height means what a bar's does; below zero only when the data is. */
function scaleOf(block: ChartBlock): Scale {
  const tops = block.variant === "stacked"
    ? block.labels.map((_, i) => block.series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0))
    : block.series.flatMap((s) => s.values);
  const min = Math.min(0, ...tops);
  const max = Math.max(0, ...tops) || (min < 0 ? 0 : 1);
  return { min, max, y: (v) => BASE - ((v - min) / (max - min)) * PLOT };
}

/** Everything at one point, for its tooltip. */
const pointText = (block: ChartBlock, i: number) =>
  `${block.labels[i]} · ${block.series.map((s) => `${s.label}: ${number(s.values[i] ?? 0)}${block.unit ? ` ${block.unit}` : ""}`).join(", ")}`;

function renderSparkline(block: ChartBlock, scale: Scale): Child {
  const n = block.labels.length;
  const step = n > 1 ? (W - PAD_X * 2) / (n - 1) : 0;
  const x = (i: number) => PAD_X + i * step;
  return html`${block.series.map((s) => {
    const pts = s.values.map((v, i) => `${x(i).toFixed(1)},${scale.y(v).toFixed(1)}`).join(" ");
    const last = `${x(n - 1).toFixed(1)} ${scale.y(s.values[n - 1] ?? 0).toFixed(1)}`;
    // A zero-length stroke with round caps: a dot that stays round when the plot is stretched.
    return html`<polyline class="cx-chart-line ${toneClass(s.tone)}" points="${pts}"/><path class="cx-chart-dot ${toneClass(s.tone)}" d="M${last}h0"/>`;
  })}${block.labels.map((_, i) => {
    const from = Math.max(0, x(i) - step / 2);
    const to = n > 1 ? Math.min(W, x(i) + step / 2) : W;
    return html`<rect class="cx-chart-hit" x="${from.toFixed(1)}" y="0" width="${(to - from).toFixed(1)}" height="${H}"><title>${pointText(block, i)}</title></rect>`;
  })}`;
}

function renderBars(block: ChartBlock, scale: Scale): Child {
  const stacked = block.variant === "stacked";
  const slot = (W - PAD_X * 2) / block.labels.length;
  const group = slot * 0.7;
  const barW = stacked ? group : group / block.series.length;
  return html`${block.labels.map((lbl, i) => {
    const left = PAD_X + i * slot + (slot - group) / 2;
    let below = 0;
    return block.series.map((s, j) => {
      const val = s.values[i] ?? 0;
      const top = scale.y(below + val);
      const height = scale.y(below) - top;
      if (stacked) below += val;
      const width = Math.max(1, stacked ? barW : barW - 1);
      return html`<rect class="cx-chart-bar ${toneClass(s.tone)}" x="${(stacked ? left : left + j * barW).toFixed(1)}" y="${top.toFixed(1)}" width="${width.toFixed(1)}" height="${height.toFixed(1)}"><title>${lbl} · ${s.label}: ${number(val)}${block.unit ? ` ${block.unit}` : ""}</title></rect>`;
    });
  })}`;
}

/** The first, middle and last label: enough to place the rest, and they fit a phone. */
function xLabels(labels: readonly string[]): string[] {
  if (labels.length < 3) return [...labels];
  return [labels[0]!, labels[Math.floor((labels.length - 1) / 2)]!, labels.at(-1)!];
}

export function renderChart(block: ChartBlock): Child {
  const scale = scaleOf(block);
  const body = block.variant === "sparkline" ? renderSparkline(block, scale) : renderBars(block, scale);
  const unit = block.unit ? ` ${block.unit}` : "";
  const zero = scale.y(0).toFixed(1);
  return html`<div class="cx-chart">
    <div class="cx-chart-plot">
      <div class="cx-chart-y"><span>${number(scale.max)}</span><span>${number(scale.min)}</span></div>
      <svg class="cx-chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${block.title ?? `${block.variant} chart`}">
        <line class="cx-chart-axis" x1="0" y1="${zero}" x2="${W}" y2="${zero}"/>
        ${body}
      </svg>
      <div class="cx-chart-x">${xLabels(block.labels).map((l) => html`<span>${l}</span>`)}</div>
    </div>
    <div class="cx-chart-legend">${block.series.map((s) =>
      html`<span class="cx-chart-key">${block.series.length > 1 ? html`<i class="cx-chart-swatch ${toneClass(s.tone)}"></i>` : ""}${s.label}, latest: ${number(s.values.at(-1) ?? 0)}${unit}</span>`,
    )}</div>
  </div>`;
}
