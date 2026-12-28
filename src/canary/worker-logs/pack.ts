/** Logs: the Workers' logs from Cloudflare, read when a page is opened. Read-only; nothing is kept. */
import type { ActionHandler } from "../actions.ts";
import type { ActionDescriptor, Block, LeafBlock, TableBlock, TabsBlock } from "../blocks.ts";
import type { Pack, View } from "../pack.ts";
import type { Plugin } from "../plugin.ts";
import { blank, shown } from "./blank.ts";
import { commandOf, LOGS_OPERATIONS, type LogsPage, pageOf } from "./commands.ts";
import { type ErrorGroup, groupErrors, isError, type Lines, type LogEvent, type LogsReader, type LogWindow, type Overview, WINDOWS } from "./observability.ts";

const ID = "logs";
const count = (n: number) => new Intl.NumberFormat("en-GB").format(n);
const plural = (n: number, one: string) => `${count(n)} ${one}${n === 1 ? "" : "s"}`;
const within = (w: LogWindow) => ({ "1h": "the last hour", "6h": "the last 6 hours", "24h": "the last 24 hours", "7d": "the last 7 days" })[w];

type Clock = (ms: number) => string;

function clockIn(timeZone: string): Clock {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  return (ms) => (ms > 0 ? f.format(ms).replace(",", "") : "—");
}

const note = (title: string, label: string, value: string, tone: "warn" | "bad" | "neutral" = "neutral"): LeafBlock => ({
  kind: "properties",
  title,
  fields: [{ label, value: shown(value, 400), tone }],
});

const link = (p: LogsPage) => {
  const command = commandOf(p);
  return command ? { command } : {};
};

const windowTabs = (p: LogsPage): TabsBlock => ({
  kind: "tabs",
  title: "How far back",
  items: WINDOWS.map((w) => ({ label: w.label, command: commandOf({ ...p, window: w.id })!, active: p.window === w.id })),
});

/** What it served, without the host: "GET /api/save → 500". */
function served(e: LogEvent): string {
  if (!e.request) return "";
  const path = e.request.replace(/^(\S+ )?https?:\/\/[^/\s]+/, "$1");
  return `${shown(path, 140)}${e.status ? ` → ${shown(e.status, 6)}` : ""}`;
}

const level = (e: LogEvent) => (isError(e) ? "error" : shown(e.level || "log", 12));
const said = (e: LogEvent, max: number) => shown(e.message || (e.outcome && e.outcome !== "ok" ? e.outcome : ""), max, "(nothing said)");

function overview({ workers, problem }: Overview, w: LogWindow): Block[] {
  const errors = workers.reduce((n, x) => n + (x.errors ?? 0), 0);
  const failing = workers.filter((x) => (x.errors ?? 0) > 0).length;
  return [
    ...(problem ? [note("Errors", "Couldn't be read", problem, "bad")] : []),
    ...(workers.length === 0 ? [] : [{
      kind: "metrics" as const,
      items: [
        { label: "Errors", value: problem ? "—" : count(errors), ...(errors > 0 ? { tone: "bad" as const } : {}) },
        { label: "Workers with errors", value: problem ? "—" : `${failing} of ${workers.length}` },
        { label: "Events", value: count(workers.reduce((n, x) => n + x.events, 0)) },
      ],
    }]),
    {
      kind: "table",
      title: "Workers",
      columns: [
        { key: "name", label: "Worker" },
        { key: "errors", label: "Errors", align: "right" },
        { key: "events", label: "Events", align: "right" },
      ],
      rows: workers.map((x, i) => ({
        id: `worker-${i}`,
        ...link({ page: "worker", worker: x.name, show: x.errors === 0 ? "lines" : "errors", window: w }),
        cells: { name: shown(x.name, 64), errors: x.errors === undefined ? "—" : count(x.errors), events: count(x.events) },
        ...((x.errors ?? 0) > 0 ? { tones: { errors: "bad" as const } } : {}),
      })),
      empty: `No Worker logged anything in ${within(w)}. Workers only keep logs with observability turned on.`,
    },
  ];
}

function stacks(groups: readonly { sample: LogEvent }[]): Block[] {
  return groups.filter((g) => g.sample.stack).slice(0, 3).map((g, i) => ({
    kind: "surface",
    id: `stack-${i}`,
    mount: "terminal",
    title: `Stack: ${said(g.sample, 90)}`,
    fallback: blank(g.sample.stack, 4000, true),
  }));
}

function errorGroups({ events, total }: Lines, worker: string, w: LogWindow, clock: Clock): Block[] {
  const groups = groupErrors(events);
  const table: TableBlock = {
    kind: "table",
    title: total > events.length ? `Errors, from the newest ${count(events.length)} of ${count(total)}` : "Errors",
    columns: [
      { key: "message", label: "Message" },
      { key: "times", label: "Times", align: "right" },
      { key: "last", label: "Last seen" },
      { key: "first", label: "First seen", priority: "secondary" },
      { key: "request", label: "Request", priority: "secondary" },
    ],
    rows: groups.slice(0, 100).map((g: ErrorGroup, i) => ({
      id: `error-${i}`,
      ...(g.sample.requestId ? link({ page: "request", id: g.sample.requestId, window: w }) : {}),
      cells: { message: said(g.sample, 240), times: count(g.count), last: clock(g.last), first: g.count > 1 ? clock(g.first) : "", request: served(g.sample) },
    })),
    empty: `No errors from ${worker} in ${within(w)}.`,
  };
  return [table, ...stacks(groups)];
}

function lineTable({ events, total }: Lines, title: string, w: LogWindow, clock: Clock, opts: { workers: boolean; links: boolean; empty: string }): Block {
  return {
    kind: "table",
    title: total > events.length ? `${title}, the newest ${count(events.length)} of ${count(total)}` : title,
    columns: [
      { key: "at", label: "Time" },
      { key: "level", label: "Level" },
      { key: "message", label: "Message" },
      ...(opts.workers ? [{ key: "worker", label: "Worker", priority: "secondary" as const }] : []),
      { key: "request", label: "Request", priority: "secondary" },
    ],
    rows: events.slice(0, 200).map((e, i) => ({
      id: `line-${i}`,
      ...(opts.links && e.requestId ? link({ page: "request", id: e.requestId, window: w }) : {}),
      cells: { at: clock(e.at), level: level(e), message: said(e, 400), request: served(e), ...(opts.workers ? { worker: shown(e.service, 64) } : {}) },
      ...(isError(e) ? { tones: { level: "bad" as const } } : /^warn/.test(e.level) ? { tones: { level: "warn" as const } } : {}),
    })),
    empty: opts.empty,
  };
}

function requestBlocks(lines: Lines, id: string, w: LogWindow, clock: Clock): Block[] {
  const { events } = lines;
  if (events.length === 0) {
    return [note("Nothing logged", "Tip", `Nothing in ${within(w)} has this ID. Try a longer window. Cloudflare can also leave requests out when a Worker's logs are sampled.`)];
  }
  const workers = [...new Set(events.map((e) => shown(e.service, 64)))];
  const first = events.find((e) => e.request);
  const outcome = events.find((e) => e.outcome && e.outcome !== "ok")?.outcome;
  return [
    {
      kind: "properties",
      title: "Request",
      fields: [
        { label: "ID", value: id, mono: true },
        ...(first ? [{ label: "Request", value: `${shown(first.request, 300)}${first.status ? ` → ${shown(first.status, 6)}` : ""}` }] : []),
        ...(outcome ? [{ label: "Outcome", value: shown(outcome, 40), tone: "bad" as const }] : []),
        { label: workers.length > 1 ? "Workers" : "Worker", value: workers.join(", ").slice(0, 480), ...(workers.length === 1 ? link({ page: "worker", worker: events[0]!.service, show: "errors", window: w }) : {}) },
        { label: "Started", value: clock(events[0]!.at) },
      ],
    },
    lineTable(lines, "Lines", w, clock, { workers: workers.length > 1, links: false, empty: "Nothing logged." }),
    ...stacks(events.map((sample) => ({ sample }))),
  ];
}

/** One box for a text or an ID. It changes nothing: it only opens the page for what was typed. */
const searchAction = (p: LogsPage): ActionDescriptor => {
  const worker = p.page === "worker" || p.page === "search" ? p.worker : undefined;
  const text = p.page === "search" ? shown(p.text, 120, "") : "";
  return {
    id: "search",
    op: `${ID}.search`,
    label: "Search",
    question: "Search the logs?",
    writeKind: `${ID}.search`,
    version: "read-only",
    fields: [{
      name: "text",
      label: worker ? `Search ${worker}` : "Search all Workers",
      kind: "text",
      required: true,
      maxLength: 120,
      placeholder: "Text, request ID or Ray ID",
      ...(text ? { defaultValue: text } : {}),
    }],
  };
};

/** A Ray ID, a trace ID or a UUID, which nobody types to find in the text of a line. */
const LOOKS_LIKE_ID = /^(?:[0-9a-f]{16}|[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9A-Z]{16})$/;

export const searchLogs: ActionHandler = async (input) => {
  const from = pageOf(input.command);
  if (!from || input.op !== `${ID}.search`) return { ok: false, message: "Logs can't do that." };
  const text = (input.fields.text ?? "").trim();
  // Cloudflare writes a Ray ID with its data centre after it in the CF-Ray header.
  const id = text.replace(/^([0-9a-f]{16})-[A-Z]{3}$/, "$1");
  const worker = from.page === "worker" || from.page === "search" ? from.worker : undefined;
  const to = commandOf(LOOKS_LIKE_ID.test(id)
    ? { page: "request", id, window: from.window }
    : { page: "search", text, ...(worker ? { worker } : {}), window: from.window });
  if (!to) return { ok: false, message: "That search is too long. Try a shorter part of the text." };
  return { ok: true, message: "Searched.", redirect: `/?${new URLSearchParams({ q: to })}` };
};

const SETUP = (missing: readonly string[]): Block => ({
  kind: "properties",
  title: "Connect Cloudflare",
  fields: [
    { label: "Missing", value: missing.join(", "), tone: "warn" },
    { label: "Account", value: "CF_ACCOUNT_ID is the account whose Workers to read" },
    { label: "Token", value: "CF_API_TOKEN is a Cloudflare API token with one account permission, Workers Observability: Read" },
    { label: "Set with", value: "wrangler secret put CF_API_TOKEN", mono: true },
  ],
});

function titleOf(p: LogsPage): Pick<View, "title" | "summary"> {
  const summary = within(p.window).replace(/^t/, "T");
  switch (p.page) {
    case "overview": return { title: "Logs", summary };
    case "worker": return { title: p.worker, summary };
    case "search": return { title: `“${shown(p.text, 60)}”`, summary: `${p.worker ? `In ${p.worker}` : "In all Workers"}, ${within(p.window)}` };
    case "request": return { title: "Request", summary };
  }
}

export function logsPack(reader: LogsReader, opts: { timeZone?: string } = {}): Pack {
  const clock = clockIn(opts.timeZone ?? "UTC");

  const read = async (p: LogsPage): Promise<{ blocks: Block[] } | { why: string }> => {
    switch (p.page) {
      case "overview": {
        const r = await reader.overview(p.window);
        return r.ok ? { blocks: overview(r.data, p.window) } : r;
      }
      case "worker": {
        const r = p.show === "errors" ? await reader.errors(p.worker, p.window) : await reader.lines({ worker: p.worker }, p.window);
        if (!r.ok) return r;
        return {
          blocks: p.show === "errors"
            ? errorGroups(r.data, p.worker, p.window, clock)
            : [lineTable(r.data, "Lines", p.window, clock, { workers: false, links: true, empty: `${p.worker} logged nothing in ${within(p.window)}.` })],
        };
      }
      case "search": {
        const r = await reader.lines({ worker: p.worker, text: p.text }, p.window);
        return r.ok
          ? { blocks: [lineTable(r.data, plural(r.data.total, "line"), p.window, clock, { workers: !p.worker, links: true, empty: `Nothing holds that text in ${within(p.window)}.` })] }
          : r;
      }
      case "request": {
        const r = await reader.request(p.id, p.window);
        return r.ok ? { blocks: requestBlocks(r.data, p.id, p.window, clock) } : r;
      }
    }
  };

  /** What a page has before anything is read. */
  const top = (p: LogsPage): Block[] => [
    ...(p.page === "worker"
      ? [{
          kind: "tabs" as const,
          title: "Show",
          items: (["errors", "lines"] as const).map((show) => ({ label: show === "errors" ? "Errors" : "All lines", command: commandOf({ ...p, show })!, active: p.show === show })),
        }]
      : []),
    windowTabs(p),
  ];

  const base = (p: LogsPage, view: View, command: string): View => ({
    ...view,
    command,
    ...titleOf(p),
    layout: "list",
    sections: [],
    blocks: reader.missing.length > 0 ? [SETUP(reader.missing)] : top(p),
    // An old Worker with an underscore in its name can be read, but not searched on its own.
    actions: reader.missing.length > 0 || (p.page === "worker" && !commandOf({ page: "search", text: "x", worker: p.worker, window: p.window })) ? [] : [searchAction(p)],
  });

  return {
    id: ID,
    name: "Logs",
    icon: "list",
    about: "Your Cloudflare Workers' logs: errors grouped by message, any text, and everything one request logged.",
    execution: "any",
    summary: reader.missing.length > 0 ? "Not connected" : "Errors, search and requests across your Workers",
    entries: [],
    defaultClicks: { [`${ID}.search`]: "once" },
    operations: LOGS_OPERATIONS,
    resolveView(command, view) {
      const p = pageOf(command);
      return p && base(p, view, command);
    },
    async loadView(command, view) {
      const p = pageOf(command);
      if (!p) return undefined;
      const ready = base(p, view, command);
      if (reader.missing.length > 0) return { view: ready };
      const got = await read(p);
      if ("why" in got) return { view: { ...ready, blocks: [...ready.blocks!, note("Logs", "Couldn't be read", got.why, "bad")] }, problem: got.why };
      return { view: { ...ready, blocks: [...ready.blocks!, ...got.blocks] } };
    },
  };
}

export const workerLogsPlugin = (reader: LogsReader, opts?: { timeZone?: string }): Plugin => ({
  id: "worker-logs",
  packs: () => [logsPack(reader, opts)],
});
