/**
 * Workers Observability (Cloudflare's Workers Logs), read-only: which Workers logged and how many
 * errors, one Worker's errors and lines, lines holding a text, and everything logged for one
 * request. Each is one POST to `/accounts/{id}/workers/observability/telemetry/query` (two for the
 * overview). Nothing is stored; an answer is reused for a few seconds in memory.
 */
import { blank } from "./blank.ts";

const BASE = "https://api.cloudflare.com/client/v4";
const HOUR = 3_600_000;

export const WINDOWS = [
  { id: "1h", label: "Last hour", ms: HOUR },
  { id: "6h", label: "6 hours", ms: 6 * HOUR },
  { id: "24h", label: "24 hours", ms: 24 * HOUR },
  { id: "7d", label: "7 days", ms: 7 * 24 * HOUR },
] as const;
export type LogWindow = (typeof WINDOWS)[number]["id"];

/** A Worker's name as Cloudflare allows it; anything else is refused before a request. */
export const SCRIPT = /^[A-Za-z0-9][\w-]{0,62}$/;
/** A request id, Ray ID or trace id. */
export const REQUEST_ID = /^[A-Za-z0-9][\w.-]{5,63}$/;

type Filter =
  | { key: string; operation: string; type: "string"; value?: string }
  | { kind: "group"; filterCombination: "or" | "and"; filters: Filter[] };

/** An event that is an error: one with an error, at level error, or an invocation that threw. */
const ERROR_FILTER: Filter = {
  kind: "group",
  filterCombination: "or",
  filters: [
    { key: "$metadata.error", operation: "exists", type: "string" },
    { key: "$metadata.level", operation: "eq", type: "string", value: "error" },
    { key: "$workers.outcome", operation: "eq", type: "string", value: "exception" },
  ],
};
const is = (key: string, value: string): Filter => ({ key, operation: "eq", type: "string", value });

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : undefined);

export type LogEvent = {
  at: number;
  service: string;
  level: string;
  message: string;
  requestId?: string;
  outcome?: string;
  request?: string;
  status?: string;
  stack?: string;
  template?: string;
};

/** What a log line said: its message, or what was logged (console.log's arguments, a JSON log's message). */
function said(source: unknown): string {
  if (typeof source === "string") return source;
  const s = obj(source);
  const m = s.message ?? s.msg;
  if (Array.isArray(m)) return m.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ");
  if (typeof m === "string") return m;
  const e = obj(s.exception ?? s.error);
  if (typeof e.message === "string") return `${typeof e.name === "string" ? `${e.name}: ` : ""}${e.message}`;
  return Object.keys(s).length ? JSON.stringify(s) : "";
}

/** A stack trace somewhere in the event, if it has one. */
function stackOf(source: unknown, m: Obj): string | undefined {
  const s = obj(source);
  return [s.stack, obj(s.exception).stack, obj(s.error).stack, s.exception, m.error].find(
    (c): c is string => typeof c === "string" && /\n\s*at\s/.test(c),
  );
}

export function eventOf(raw: unknown): LogEvent {
  const e = obj(raw);
  const m = obj(e.$metadata);
  const w = obj(e.$workers);
  const ev = obj(w.event);
  const req = obj(ev.request);
  const error = str(m.error);
  const url = str(req.url) ?? str(m.url);
  return {
    at: typeof e.timestamp === "number" ? e.timestamp : Date.parse(String(m.startTime ?? "")) || 0,
    service: str(m.service) ?? str(w.scriptName) ?? "?",
    level: str(m.level) ?? (error ? "error" : ""),
    message: str(m.message) ?? error ?? said(e.source),
    requestId: str(w.requestId) ?? str(m.requestId) ?? str(m.rayId),
    outcome: str(w.outcome),
    request: url ? `${str(req.method) ?? ""} ${url}`.trim() : undefined,
    status: str(obj(ev.response).status) ?? str(m.statusCode),
    stack: stackOf(e.source, m),
    template: str(m.errorTemplate) ?? str(m.messageTemplate),
  };
}

export const isError = (e: LogEvent) => e.level === "error" || e.level === "fatal" || e.outcome === "exception";

export type ErrorGroup = { count: number; first: number; last: number; sample: LogEvent };

/** An error's message with what differs between occurrences (numbers, ids) made the same. */
const shapeOf = (e: LogEvent) =>
  e.template ?? blank(e.message, 200).replace(/\b[0-9a-f]{8,}\b|\b[0-9a-f-]{36}\b/gi, "…").replace(/\d+/g, "#");

/** Events grouped by what they say, most frequent first. The sample is the newest, or the newest with a stack. */
export function groupErrors(events: readonly LogEvent[]): ErrorGroup[] {
  const by = new Map<string, ErrorGroup>();
  for (const e of [...events].sort((a, b) => b.at - a.at)) {
    const key = shapeOf(e);
    const g = by.get(key);
    if (!g) by.set(key, { count: 1, first: e.at, last: e.at, sample: e });
    else {
      g.count++;
      g.first = e.at;
      if (!g.sample.stack && e.stack) g.sample = e;
    }
  }
  return [...by.values()].sort((a, b) => b.count - a.count || b.last - a.last);
}

/** The counts of a `calculations` answer by group value (the Worker's name). */
function countsOf(result: Obj): Map<string, number> {
  const out = new Map<string, number>();
  const first = obj(Array.isArray(result.calculations) ? result.calculations[0] : undefined);
  for (const a of Array.isArray(first.aggregates) ? first.aggregates : []) {
    const ag = obj(a);
    const name = str(obj(Array.isArray(ag.groups) ? ag.groups[0] : undefined).value);
    const n = typeof ag.value === "number" ? ag.value : ag.count;
    if (name && typeof n === "number") out.set(name, Math.round(n));
  }
  return out;
}

export type Answer<T> = { ok: true; data: T } | { ok: false; why: string };
export type WorkerCount = { name: string; events: number; /** Undefined when the errors couldn't be read. */ errors?: number };
export type Overview = { workers: WorkerCount[]; problem?: string };
/** `total` is how many there were; `events` are the newest of them, newest first. */
export type Lines = { events: LogEvent[]; total: number };

export type LogsReader = {
  /** What's missing before anything can be read. */
  missing: string[];
  overview(w: LogWindow): Promise<Answer<Overview>>;
  errors(worker: string, w: LogWindow): Promise<Answer<Lines>>;
  lines(q: { worker?: string; text?: string }, w: LogWindow): Promise<Answer<Lines>>;
  /** Oldest first. */
  request(id: string, w: LogWindow): Promise<Answer<Lines>>;
};

const REUSE_MS = 15_000;
const KEEP = 30;

export function createLogsReader(opts: {
  account?: string;
  token?: string;
  fetchFn?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}): LogsReader {
  const account = opts.account?.trim() ?? "";
  const token = opts.token?.trim() ?? "";
  const fetchFn = opts.fetchFn ?? ((input, init) => fetch(input, init));
  const now = opts.now ?? Date.now;
  const missing = [...(account ? [] : ["CF_ACCOUNT_ID"]), ...(token ? [] : ["CF_API_TOKEN"])];
  const recent = new Map<string, { at: number; answer: Promise<Answer<unknown>> }>();

  /** One query. Never throws: a refusal or failure is a sentence for the page. */
  async function ask(w: LogWindow, view: "events" | "calculations", limit: number, parameters: Obj): Promise<Answer<Obj>> {
    if (missing.length > 0) return { ok: false, why: `${missing.join(" and ")} ${missing.length > 1 ? "aren't" : "isn't"} set on this Worker.` };
    const to = now();
    let res: Response;
    let body: Obj;
    try {
      res = await fetchFn(`${BASE}/accounts/${encodeURIComponent(account)}/workers/observability/telemetry/query`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        // `dry` keeps the query out of the account's saved history.
        body: JSON.stringify({
          queryId: "dovre-logs",
          timeframe: { from: to - WINDOWS.find((x) => x.id === w)!.ms, to },
          view,
          limit,
          dry: true,
          parameters: { datasets: [], filterCombination: "and", ...parameters },
        }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
      });
      body = obj(await res.json().catch(() => undefined));
    } catch (err) {
      const name = (err as Error)?.name;
      return { ok: false, why: name === "TimeoutError" || name === "AbortError" ? "Cloudflare didn't answer in time. Try a shorter window." : "Cloudflare couldn't be reached." };
    }
    const said = (Array.isArray(body.errors) ? body.errors : []).map((e) => str(obj(e).message)).filter(Boolean).join("; ");
    const more = said ? ` (${blank(said, 160)})` : "";
    if (res.status === 401 || res.status === 403) {
      return { ok: false, why: `Cloudflare refused CF_API_TOKEN${more}. It needs the account permission Workers Observability: Read.` };
    }
    if (res.status === 429) return { ok: false, why: "Cloudflare says there were too many queries. Try again in a minute." };
    if (!res.ok || body.success === false || !body.result || typeof body.result !== "object") {
      return { ok: false, why: `Cloudflare answered HTTP ${res.status}${more}.` };
    }
    return { ok: true, data: obj(body.result) };
  }

  async function events(w: LogWindow, limit: number, parameters: Obj): Promise<Answer<Lines>> {
    const r = await ask(w, "events", limit, parameters);
    if (!r.ok) return r;
    const found = obj(r.data.events);
    const list = (Array.isArray(found.events) ? found.events : []).map(eventOf).sort((a, b) => b.at - a.at);
    return { ok: true, data: { events: list, total: Math.max(list.length, typeof found.count === "number" ? found.count : 0) } };
  }

  /** The same question again within seconds, such as the page read again before a search from it. */
  function reuse<T>(key: string, read: () => Promise<Answer<T>>): Promise<Answer<T>> {
    const hit = recent.get(key);
    if (hit && now() - hit.at < REUSE_MS) return hit.answer as Promise<Answer<T>>;
    const answer = read();
    recent.delete(key);
    recent.set(key, { at: now(), answer });
    if (recent.size > KEEP) recent.delete(recent.keys().next().value!);
    void answer.then((a) => {
      if (!a.ok && recent.get(key)?.answer === answer) recent.delete(key);
    });
    return answer;
  }

  const counts = (w: LogWindow, filters: Filter[]) =>
    ask(w, "calculations", 100, {
      filters,
      calculations: [{ operator: "count", alias: "n" }],
      groupBys: [{ type: "string", value: "$metadata.service" }],
      orderBy: { value: "n", order: "desc" },
      limit: 100,
    });

  return {
    missing,
    overview: (w) =>
      reuse(`overview ${w}`, async () => {
        const [all, bad] = await Promise.all([counts(w, []), counts(w, [ERROR_FILTER])]);
        if (!all.ok) return all;
        const events = countsOf(all.data);
        const errors = bad.ok ? countsOf(bad.data) : undefined;
        // One that only shows up among the errors still belongs on the list.
        const names = new Set([...events.keys(), ...(errors?.keys() ?? [])]);
        const workers = [...names].map((name) => ({
          name,
          events: Math.max(events.get(name) ?? 0, errors?.get(name) ?? 0),
          ...(errors ? { errors: errors.get(name) ?? 0 } : {}),
        }));
        workers.sort((a, b) => (b.errors ?? 0) - (a.errors ?? 0) || b.events - a.events);
        return { ok: true, data: { workers, ...(bad.ok ? {} : { problem: bad.why }) } };
      }),
    errors: (worker, w) =>
      reuse(`errors ${w} ${worker}`, () => events(w, 300, { filters: [is("$metadata.service", worker), ERROR_FILTER] })),
    lines: ({ worker, text }, w) =>
      reuse(`lines ${w} ${worker ?? ""} ${text ?? ""}`, () =>
        events(w, 100, {
          filters: worker ? [is("$metadata.service", worker)] : [],
          ...(text ? { needle: { value: text, isRegex: false, matchCase: false } } : {}),
        })),
    request: (id, w) =>
      reuse(`request ${w} ${id}`, async () => {
        const keys = ["$metadata.requestId", "$workers.requestId", "$metadata.rayId", "$metadata.traceId"];
        const r = await events(w, 200, { filters: [{ kind: "group", filterCombination: "or", filters: keys.map((k) => is(k, id)) }] });
        return r.ok ? { ok: true, data: { ...r.data, events: r.data.events.toReversed() } } : r;
      }),
  };
}
