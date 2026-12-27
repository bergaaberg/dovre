/**
 * What the Skribb tabs are built from: tables, metrics and charts out of remote text, and the one
 * place that decides what a failed, missing or odd-shaped area looks like. Never a zero.
 */
import { type Block, BLOCK_LIMITS, type LeafBlock, type MetricItem, type Tone, validateBlocks } from "../../blocks.ts";
import type { Account } from "../accounts.ts";
import { clock } from "../format.ts";
import type { Area } from "../reports/area.ts";
import { type Read, REPORTS, type ReportName, type SkribbSnapshot } from "../reports.ts";
import { safeOpsId, sanitizeOpsText, type SkribbTab } from "../types.ts";

export type Cell = string | { text: string; tone?: Tone };
/** A column: its heading, `num` when it holds numbers, `minor` when a phone can do without it. */
export type Col = string | { label: string; num?: boolean; minor?: boolean };
export type Line = { id: string; cells: Cell[]; command?: string };

export function table(title: string | undefined, cols: Col[], lines: Line[], empty = "None."): LeafBlock {
  const columns = cols.map((c, i) => {
    const col = typeof c === "string" ? { label: c } : c;
    return {
      key: `c${i}`,
      label: col.label,
      ...("num" in col && col.num ? { align: "right" as const } : {}),
      priority: "minor" in col && col.minor ? ("secondary" as const) : ("primary" as const),
    };
  });
  const seen = new Map<string, number>();
  const rows = lines.slice(0, BLOCK_LIMITS.maxTableRows).map((line) => {
    const base = safeOpsId(line.id);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const cells: Record<string, string> = {};
    const tones: Record<string, Tone> = {};
    line.cells.forEach((cell, i) => {
      const c = typeof cell === "string" ? { text: cell } : cell;
      cells[`c${i}`] = sanitizeOpsText(c.text, 300, "");
      if ("tone" in c && c.tone) tones[`c${i}`] = c.tone;
    });
    return { id: n > 1 ? `${base}-n${n}` : base, cells, tones, ...(line.command ? { command: line.command } : {}) };
  });
  const cut = lines.length > rows.length ? ` (first ${rows.length} of ${lines.length})` : "";
  return { kind: "table", ...(title ? { title: `${title}${cut}` } : {}), columns, rows, empty };
}

export const metrics = (title: string | undefined, items: (MetricItem | undefined | false)[]): LeafBlock => ({
  kind: "metrics",
  ...(title ? { title } : {}),
  items: items.filter((i): i is MetricItem => !!i),
});

export function chart(title: string, variant: "sparkline" | "columns", labels: string[], label: string, values: number[], unit?: string): LeafBlock[] {
  const from = Math.max(0, labels.length - BLOCK_LIMITS.maxChartPoints);
  if (labels.length - from < 2) return [];
  return [{ kind: "chart", variant, title, labels: labels.slice(from), series: [{ label, values: values.slice(from), tone: "accent" }], ...(unit ? { unit } : {}) }];
}

const message = (title: string, label: string, text: string, tone: Tone): LeafBlock => ({
  kind: "properties",
  title,
  fields: [{ label, value: sanitizeOpsText(text, 300, "No reason given."), tone }],
});

export const failed = (title: string, why: string): LeafBlock => message(title, "Couldn't be read", why, "bad");

/** What stands in for a page that's read when it's opened. */
export const unreadPage = failed;

/** Blocks as built, or a note in their place: one odd answer from Skribb never takes the page down. */
export function safely(title: string, build: () => Block[]): Block[] {
  try {
    return validateBlocks(build());
  } catch {
    return [failed(title, "Skribb's answer had a shape this page doesn't know.")];
  }
}

/** One area of a report. `null` is not configured in Skribb; missing is a Skribb older than the page. */
export function area<T>(title: string, a: Area<T> | null | undefined, build: (data: T) => Block[]): Block[] {
  if (a === undefined) return [message(title, "Not sent yet", "The deployed Skribb doesn't report this.", "neutral")];
  if (a === null) return [message(title, "Not configured", "Skribb has no analytics token, so it can't say.", "warn")];
  if ("error" in a) return [failed(title, a.error)];
  return safely(title, () => build(a.data));
}

/** A whole report: its blocks, with a line on top when they're from before a failed read. */
export function report<T>(name: ReportName, read: Read<T>, build: (data: T) => Block[]): Block[] {
  const { label } = REPORTS[name];
  if (!("at" in read)) return [failed(label, read.error)];
  const data = read.data;
  return [
    ...(read.error ? [message(`${label} is from ${clock(read.at)}`, "Latest read failed", read.error, "warn")] : []),
    ...safely(label, () => build(data)),
  ];
}

/** The reports with no answer newer than a failure. */
export const failures = (snap: SkribbSnapshot): { name: ReportName; error: string; at?: number }[] =>
  (Object.keys(REPORTS) as ReportName[]).flatMap((name) => {
    const r: Read<unknown> = snap.reports[name];
    return r.error ? [{ name, error: r.error, ...("at" in r ? { at: r.at } : {}) }] : [];
  });

/** Data with a tone only when there is some: a count that's fine is plain. */
export const flag = (n: number, text: string, tone: Tone = "bad"): Cell => (n > 0 ? { text, tone } : text);

export const section = (title: string, note: string | undefined, blocks: LeafBlock[]): Block => ({
  kind: "section",
  title,
  ...(note ? { note: sanitizeOpsText(note, 480) } : {}),
  blocks,
});

/** What every tab is drawn from. `accounts` is undefined when the roster couldn't be read. */
export type Ctx = { snap: SkribbSnapshot; now: number; accounts?: readonly Account[] };

export const tabCommand = (tab: SkribbTab) => (tab === "overview" ? "packs skribb" : `packs skribb tab ${tab}`);

/** Anyone at Skribb by address, when it's one a command can carry. */
export const customerCommand = (email: string): string | undefined =>
  /^[a-zA-Z0-9][a-zA-Z0-9._@+-]{0,127}$/.test(email) ? `packs skribb customer ${email}` : undefined;

/** Something with a page of its own, such as a message, an incident or an image brief, when its ID is one a command can carry. */
export const recordCommand = (what: "message" | "report" | "application" | "incident" | "brief", id: string) =>
  /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id) ? `packs skribb ${what} ${id}` : undefined;

/** An account's own page, when it's one this snapshot lists under an id that can be addressed. */
export function accountCommand(ctx: Ctx, by: { id: string } | { email: string } | { handle: string }): string | undefined {
  const same = (a: Account) => ("id" in by ? a.id === by.id : "handle" in by ? a.handle === by.handle : a.email.toLowerCase() === by.email.toLowerCase());
  const found = ctx.accounts?.find(same);
  return found && safeOpsId(found.id) === found.id ? `packs skribb show acct-${found.id}` : undefined;
}
