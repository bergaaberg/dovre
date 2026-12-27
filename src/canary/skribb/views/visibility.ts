/** Visibility: whether Google shows skribb.no and for what, and which answer engines and crawlers fetch it. */
import type { Block, LeafBlock, MetricItem } from "../../blocks.ts";
import { count, plural, share, signedCount } from "../format.ts";
import { type Area, dataOf } from "../reports/area.ts";
import { type LiveFetches, type Search, type SearchRow, type Visibility, VISIBILITY_DAYS, type VisibilityDays, type VisibilityQuery, type Zone } from "../reports/synlighet.ts";
import { sanitizeOpsText } from "../types.ts";
import { field } from "./customer.ts";
import { area, failed, metrics, safely, tabCommand, table } from "./kit.ts";

const FRONT = "front.";
/** «/guider/frakt» as a command can carry it: «guider.frakt», and «front.» for the front page (no path ends in a slash
 *  here, so no other gives that). Undefined for a path a command can't hold. */
export const pathToken = (path: string | null): string | undefined => {
  if (path === "/") return FRONT;
  const token = path && /^\/[a-zA-Z0-9][a-zA-Z0-9_-]*(?:\/[a-zA-Z0-9_-]+)*$/.test(path) ? path.slice(1).replaceAll("/", ".") : undefined;
  return token && token.length <= 64 ? token : undefined;
};
export const pathOfToken = (token: string): string | undefined => (token === FRONT ? "/" : /^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(token) ? `/${token.replaceAll(".", "/")}` : undefined);

export function visibilityCommand(days: VisibilityDays, path?: string | null): string | undefined {
  const flags = days === "90" ? "" : ` --days ${days}`;
  if (path) {
    const token = pathToken(path);
    return token && `packs skribb visibility${flags} --page ${token}`;
  }
  return flags ? `packs skribb visibility${flags}` : tabCommand("visibility");
}

const position = (p: number) => (p > 0 ? p.toFixed(1) : "—");
const wholeShare = (part: number, all: number) => (all > 0 ? `${Math.round((part / all) * 100)}%` : "—");

/** A page as it reads: its path on skribb.no, with the host on a publication. A search is as it was typed. */
function pretty(key: string): string {
  try {
    const url = key.startsWith("http") ? new URL(key) : undefined;
    return url ? `${url.host === "skribb.no" ? "" : url.host}${url.pathname}` : key;
  } catch {
    return key;
  }
}

const NUMBERS = [{ label: "Shown", num: true }, { label: "Clicks", num: true }, { label: "Position", num: true }];
const numbers = (r: { impressions: number; clicks: number; position: number }) => [count(r.impressions), count(r.clicks), position(r.position)];

const rowsTable = (title: string, head: string, rows: readonly SearchRow[], days: VisibilityDays, empty: string): LeafBlock =>
  table(title, [head, ...NUMBERS], rows.map((r, i) => ({ id: `row-${i}`, command: r.path ? visibilityCommand(days, r.path) : undefined, cells: [pretty(r.keys[0] ?? ""), ...numbers(r)] })), empty);

function headline(v: Visibility): LeafBlock[] {
  const s = dataOf(v.search);
  const live = dataOf(v.live);
  const before = s?.before ?? undefined;
  const against = (now: number, then: number | undefined) => (then === undefined ? "" : `${signedCount(now - then)} on the ${v.days} days before`);
  const items: MetricItem[] = [];
  if (s) {
    const { apex } = s;
    items.push(
      { label: "Clicks from Google", value: count(apex.clicks), note: against(apex.clicks, before?.clicks) },
      { label: "Times shown", value: count(apex.impressions), note: against(apex.impressions, before?.impressions) },
      { label: "Clicked when shown", value: share(apex.clicks, apex.impressions), note: before ? `Was ${share(before.clicks, before.impressions)}` : "" },
      { label: "Average position", value: position(apex.position), note: before ? `Was ${position(before.position)}` : "" },
    );
  }
  if (v.signups && "data" in v.signups) {
    const o = v.signups.data;
    items.push({ label: "Signups from search", value: count(o.search), note: `${against(o.search, o.before.search)}. ${count(o.ai)} from an AI answer, ${count(o.total)} in all` });
  }
  if (live) items.push({ label: "Fetched for an AI answer", value: count(live.total), note: `${plural(live.pages, "page")}, last ${live.days} days` });
  return [
    ...(items.length > 0 ? [metrics("In short", items.map(({ note, ...i }) => (note ? { ...i, note } : i)))] : []),
    ...(v.signups && "error" in v.signups ? [failed("Signups from search", v.signups.error)] : []),
  ];
}

/** One page: what it was written for above what it was shown for, so a mismatch is seen at once. */
function onePage(s: Search, path: string, days: VisibilityDays): Block[] {
  const targets = Array.isArray(s.targets) ? s.targets : [];
  return [
    { kind: "properties", title: sanitizeOpsText(path, 100), fields: [field("Showing", "The searches behind this page"), field("Back", "All pages", { command: visibilityCommand(days) })] },
    ...(targets.length > 0
      ? [table("Written for", ["Search", ...NUMBERS], targets.map((t, i) => ({ id: `target-${i}`, cells: [t.query, ...(t.row ? numbers(t.row) : ["Not shown", "", ""])] })))]
      : []),
    rowsTable("Shown for", "Search", s.pageQueries ?? [], days, "Google hasn't shown this page for any search in the window."),
  ];
}

function searchBlocks(s: Search, v: Visibility, days: VisibilityDays): Block[] {
  return [
    ...(v.drilled ? onePage(s, v.drilled, days) : []),
    rowsTable("Nearly there: position 11 to 40, where a rewrite can move it", "Page", s.nearMiss, days, "Nothing is close in this window."),
    rowsTable("Searches skribb.no is shown for", "Search", s.queries, days, "No searches in this window."),
    rowsTable("Pages", "Page", s.pages, days, "No pages were shown in this window."),
  ];
}

function hostsTable(s: Search): LeafBlock {
  const all = s.hosts.reduce((n, h) => n + h.impressions, 0);
  return table(`Times shown, by host (skribb.no is ${s.apexShare}%)`, ["Host", { label: "Shown", num: true }, { label: "Clicks", num: true }, { label: "Share", num: true }],
    s.hosts.map((h) => ({ id: h.host, cells: [h.host, count(h.impressions), count(h.clicks), wholeShare(h.impressions, all)] })), "Nothing was shown in this window. Google is two to three days behind.");
}

const fetchedTable = (l: LiveFetches): LeafBlock =>
  table("Fetched live because somebody asked an AI", ["Page", "By", { label: "Fetches", num: true }, { label: "Failed", num: true }],
    l.rows.map((r, i) => ({ id: `fetch-${i}`, cells: [pretty(`https://${r.host}${r.path}`), r.vendor, count(r.requests), r.failed > 0 ? { text: count(r.failed), tone: "warn" as const } : "0"] })), `None in ${l.days} days.`);

const CRAWLER: Record<string, string> = { answer: "Answer engine", search: "Search engine", tool: "Tool", social: "Sharing", ours: "Ourselves" };

function zoneBlocks(z: Zone, days: number): Block[] {
  return [
    metrics("Who fetches skribb.no and the publications", [
      { label: "Fetches", value: count(z.total), note: `Last ${z.days} days${z.days < days ? ", which is all Cloudflare keeps" : ""}` },
      { label: "Answer engines per search engine", value: z.ratio > 0 ? `${z.ratio.toFixed(1)}×` : "—" },
      { label: "Our own", value: wholeShare(z.ours, z.total), note: "Checks, scripts and the CLI" },
    ]),
    table("Crawlers", ["Crawler", "Kind", { label: "Fetches", num: true }, { label: "Share", num: true }],
      z.crawlers.map((c) => ({ id: c.name, cells: [c.name, Object.hasOwn(CRAWLER, c.kind) ? CRAWLER[c.kind]! : c.kind, count(c.requests), wholeShare(c.requests, z.crawlerTotal)] })), "No named crawlers in this window."),
    ...(z.missing.length > 0 ? [{ kind: "properties" as const, title: "Not seen", fields: [field("No fetches from", z.missing.join(", "), { tone: "warn" })] }] : []),
  ];
}

/** An area whose secret may be missing on skribb-web, named so it can be set. */
const behind = <T>(title: string, a: Area<T> | null, secret: string, build: (data: T) => Block[]): Block[] =>
  a === null ? [{ kind: "properties", title, fields: [field("Not configured", `Set ${secret} on skribb-web`, { tone: "warn" })] }] : area(title, a, build);

export function visibilityBlocks(v: Visibility, q: VisibilityQuery): Block[] {
  const { days } = q;
  return [
    { kind: "tabs", title: "Window", items: VISIBILITY_DAYS.map((d) => ({ label: `${d} days`, command: visibilityCommand(d, q.page) ?? visibilityCommand(d)!, active: d === days })) },
    ...safely("In short", () => headline(v)),
    ...behind("Google", v.search, "GSC_SERVICE_ACCOUNT_JSON", (s) => searchBlocks(s, v, days)),
    ...(v.live === undefined ? [] : behind("Fetched for an AI answer", v.live, "CF_ZONE_ANALYTICS_TOKEN", (l) => [fetchedTable(l)])),
    ...(v.search && "data" in v.search ? area("Hosts", v.search, (s) => [hostsTable(s)]) : []),
    ...behind("Crawlers", v.zone, "CF_ZONE_ANALYTICS_TOKEN", (z) => zoneBlocks(z, v.days)),
  ];
}
