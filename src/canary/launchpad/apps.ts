/**
 * Launchpad's apps and what they say about themselves. An app answers two questions, `health()` and
 * `ops()`, over a Workers service binding (`APP_<NAME>`) or over HTTP (`APP_<NAME>_URL`, with
 * `APP_<NAME>_TOKEN`). The binding is the whole connection: nothing else is set up per app.
 */
import { safeOpsId, sanitizeOpsText } from "../text.ts";

export type AppTone = "ok" | "warn" | "bad" | "neutral";
export type AppHealth = { tone: AppTone; summary: string };
export type AppMetric = { label: string; value: string };
export type AppAlert = { id: string; tone: AppTone; title: string };
export type AppFigures = { metrics: AppMetric[]; alerts: AppAlert[] };

/** An app's `Ops` entrypoint, as a service binding gives it. */
export type AppOps = { health(): Promise<unknown>; ops(): Promise<unknown> };

export type App = {
  id: string;
  name: string;
  /** What connects it, for whoever has to fix it: a binding or a host name. */
  via: string;
  /** Why it can't even be asked. */
  broken?: string;
  ask(what: "health" | "ops", signal: AbortSignal): Promise<unknown>;
};

export type AppAnswer = { health: AppHealth; figures?: AppFigures; figuresError?: string; at: number };
export type AppStatus = Pick<App, "id" | "name" | "via"> & {
  /** The last time it answered, which is before now when there's an `error`. */
  last?: AppAnswer;
  error?: string;
  /** Reads in a row without an answer. */
  misses: number;
};
export type AppsReader = { read(): Promise<AppStatus[]> };

export const MAX_METRICS = 12;
export const MAX_ALERTS = 20;
const TIMEOUT_MS = 5_000;
const KEY = /^APP_([A-Z][A-Z0-9_]{0,31})$/;
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** A missing method, as a plain call and as Workers RPC say it. */
const MISSING = /is not a function|does not implement the method/i;

const nameOf = (id: string) => id.split("-").filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
const idOf = (key: string) => key.toLowerCase().replace(/_+/g, "-").replace(/-$/, "");
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

function bound(key: string, ops: AppOps): App {
  const id = idOf(key.slice(4));
  return {
    id,
    name: nameOf(id),
    via: key,
    async ask(what) {
      try {
        return await ops[what]();
      } catch (err) {
        if (MISSING.test(messageOf(err))) throw new Error(`It has no ${what}(). Does it export Ops, and does ${key} name that entrypoint?`);
        throw err;
      }
    },
  };
}

function overHttp(key: string, raw: string, token: string | undefined, fetchFn: typeof fetch): App {
  const id = idOf(key.slice(4));
  const app = { id, name: nameOf(id) };
  let url: URL | undefined;
  try {
    url = new URL(raw);
  } catch {}
  // A token never travels in the clear, except to this computer.
  if (!url || !(url.protocol === "https:" || (url.protocol === "http:" && LOCAL.has(url.hostname)))) {
    return { ...app, via: `${key}_URL`, broken: `${key}_URL must be an https address.`, ask: async () => undefined };
  }
  const base = `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  return {
    ...app,
    via: url.host,
    async ask(what, signal) {
      const res = await fetchFn(`${base}/${what}`, {
        headers: { accept: "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        redirect: "manual",
        signal,
      });
      if (res.status === 401 || res.status === 403) throw new Error(`It refused ${key}_TOKEN (HTTP ${res.status}).`);
      if (!res.ok) throw new Error(`It answered HTTP ${res.status}.`);
      return res.json();
    },
  };
}

/** Every app the environment connects, by name. A binding wins over a URL for the same app. */
export function appsFromEnv(env: object, fetchFn: typeof fetch = (...a) => fetch(...a)): App[] {
  const vars = env as Record<string, unknown>;
  const apps = new Map<string, App>();
  const add = (app: App) => apps.has(app.id) || apps.set(app.id, app);
  const keys = Object.keys(vars).sort();
  for (const key of keys) {
    const value = vars[key];
    if (KEY.test(key) && value && typeof value !== "string") add(bound(key, value as AppOps));
  }
  for (const full of keys) {
    const key = full.replace(/_URL$/, "");
    const value = vars[full];
    if (key === full || !KEY.test(key) || typeof value !== "string" || !value.trim()) continue;
    const token = vars[`${key}_TOKEN`];
    add(overHttp(key, value.trim(), typeof token === "string" ? token.trim() || undefined : undefined, fetchFn));
  }
  return [...apps.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const record = (v: unknown) => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const text = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? sanitizeOpsText(String(v), max, "") : "");
const toneOf = (v: unknown): AppTone => (v === "ok" || v === "warn" || v === "bad" ? v : "neutral");

export function healthOf(raw: unknown): AppHealth | undefined {
  const r = record(raw);
  return r && typeof r.tone === "string" ? { tone: toneOf(r.tone), summary: text(r.summary, 200) } : undefined;
}

export function figuresOf(raw: unknown): AppFigures | undefined {
  const r = record(raw);
  if (!r) return undefined;
  const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, 100).map((x) => record(x) ?? {}) : []);
  const seen = new Set<string>();
  return {
    metrics: list(r.metrics)
      .map((m) => ({ label: text(m.label, 60), value: text(m.value, 60) }))
      .filter((m) => m.label && m.value)
      .slice(0, MAX_METRICS),
    alerts: list(r.alerts)
      .map((a) => ({ id: safeOpsId(text(a.id, 64) || text(a.title, 64)), tone: toneOf(a.tone), title: text(a.title, 200) }))
      .filter((a) => a.title && !seen.has(a.id) && seen.add(a.id))
      .slice(0, MAX_ALERTS),
  };
}

async function ask(app: App, what: "health" | "ops", ms: number): Promise<unknown> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      app.ask(what, stop.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`No answer in ${ms / 1000} seconds.`));
          stop.abort();
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Reads every app side by side. One that fails keeps its last answer, marked with what went wrong. */
export function createAppsReader(apps: readonly App[], opts: { now?: () => number; timeoutMs?: number } = {}): AppsReader {
  const now = opts.now ?? Date.now;
  const ms = opts.timeoutMs ?? TIMEOUT_MS;
  const known = new Map<string, AppStatus>();

  const readOne = async (app: App): Promise<AppStatus> => {
    const { id, name, via } = app;
    const before = known.get(id);
    try {
      if (app.broken) throw new Error(app.broken);
      const [h, o] = await Promise.allSettled([ask(app, "health", ms), ask(app, "ops", ms)]);
      if (h.status === "rejected") throw h.reason;
      const health = healthOf(h.value);
      if (!health) throw new Error("Its health() answered something Launchpad can't read.");
      const figures = o.status === "fulfilled" ? figuresOf(o.value) : undefined;
      const figuresError = figures
        ? undefined
        : sanitizeOpsText(o.status === "rejected" ? messageOf(o.reason) : "Its ops() answered something Launchpad can't read.", 200);
      return { id, name, via, misses: 0, last: { health, at: now(), ...(figures ? { figures } : { figuresError }) } };
    } catch (err) {
      const error = sanitizeOpsText(messageOf(err), 200, "It failed without saying why.");
      return { id, name, via, error, misses: (before?.misses ?? 0) + 1, ...(before?.last ? { last: before.last } : {}) };
    }
  };

  return {
    async read() {
      const read = await Promise.all(apps.map(readOne));
      for (const status of read) known.set(status.id, status);
      return read;
    },
  };
}
