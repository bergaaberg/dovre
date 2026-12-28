/** Reads every watched app's last 24 hours. Each source can fail alone, and says so in `problems`. */
import { safeOpsId, sanitizeOpsText } from "../text.ts";
import { type Api, addUp, byHost, byWorker, type Deploy, databaseSizes, flat, type Hourly, hourStarts, lastDeploy, sum } from "./cloudflare.ts";

export const DAY_MS = 86_400_000;

/** An app to watch, by the names Cloudflare knows its parts by. */
export type WatchedApp = {
  id: string;
  name: string;
  site?: string;
  /** Its Workers. A name ending in `*` takes every one not already named, together on one row. */
  workers: readonly string[];
  /** Its D1 databases, named the same way. */
  databases?: readonly string[];
  /** For a Worker that only serves static files, and so never runs: the host names it answers for. */
  hosts?: Readonly<Record<string, readonly string[]>>;
  /** The service binding whose `health()` tells what the app knows about itself, as cards. */
  asks?: string;
};

/** What an app says about itself. */
export type Card = {
  title: string;
  subtitle?: string;
  facts: { label: string; value: string }[];
  items: { title: string; detail?: string }[];
};
export type Own = { cards: Card[] } | { problem: string };

/** One name, or for a name ending in `*` every one it took. */
export type Group = { name: string; members: string[]; many: boolean };
export type WorkerHealth = Group & { hourly: Hourly; deploy?: Deploy | { problem: string } | null };
export type DatabaseHealth = Group & { bytes: number | null };
export type AppHealth = {
  id: string;
  name: string;
  site?: string;
  workers: WorkerHealth[];
  /** Null when the sizes couldn't be read. */
  databases: DatabaseHealth[] | null;
  own?: Own;
};
export type Health = { at: number; hours: number[]; apps: AppHealth[] };
export type Problem = { id: "requests" | "sites" | "databases"; text: string };
/** `health` is missing when requests couldn't be read: without them there's nothing to say about an app. */
export type Reading = { health?: Health; problems: Problem[]; limited: boolean };

const reason = (err: unknown) => sanitizeOpsText(err instanceof Error ? err.message : String(err), 200, "It failed without saying why.");
const isLimit = (text: string) => /\b429\b|rate limit/i.test(text);

/** The names each pattern takes from those there are; a name is taken once. */
export function groupsOf(patterns: readonly string[], names: Iterable<string>): Group[] {
  const all = [...names];
  const taken = new Set(patterns.filter((p) => !p.endsWith("*")));
  return patterns.map((name) => {
    if (!name.endsWith("*")) return { name, members: [name], many: false };
    const members = all.filter((n) => n.startsWith(name.slice(0, -1)) && !taken.has(n)).sort();
    for (const m of members) taken.add(m);
    return { name, members, many: true };
  });
}

const record = (v: unknown) => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const list = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, max).map(record) : []);
const said = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? sanitizeOpsText(String(v), max, "") : "");

export function cardsOf(raw: unknown): Card[] {
  return list(raw, 5).flatMap((c) => {
    const title = said(c.title, 100);
    if (!title) return [];
    const subtitle = said(c.subtitle, 200);
    return [{
      title,
      ...(subtitle ? { subtitle } : {}),
      facts: list(c.facts, 30).map((f) => ({ label: said(f.label, 60), value: said(f.value, 300) })).filter((f) => f.label && f.value),
      items: list(c.items, 50).flatMap((i) => {
        const detail = said(i.detail, 200);
        return said(i.title, 200) ? [{ title: said(i.title, 200), ...(detail ? { detail } : {}) }] : [];
      }),
    }];
  });
}

const ASK_MS = 5_000;

async function askOwn(app: WatchedApp, env: Readonly<Record<string, unknown>>): Promise<Own | undefined> {
  const ops = app.asks ? (env[app.asks] as { health?(): Promise<unknown> } | undefined) : undefined;
  if (!ops) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`No answer in ${ASK_MS / 1000} seconds.`)), ASK_MS);
    });
    return { cards: cardsOf(await Promise.race([ops.health!(), late])) };
  } catch (err) {
    return { problem: reason(err) };
  } finally {
    clearTimeout(timer);
  }
}

type Traffic = { workers: Map<string, Hourly>; hosts: Map<string, Hourly> };

/** Requests over a window, both kinds. Fails when the Workers' can't be read; `sites` says when only the hosts' can't. */
async function traffic(api: Api, apps: readonly WatchedApp[], since: number, until: number): Promise<Traffic & { sites?: string }> {
  const names = [...new Set(apps.flatMap((a) => Object.values(a.hosts ?? {}).flat()))];
  let sites: string | undefined;
  const [workers, hosts] = await Promise.all([
    byWorker(api, since, until),
    byHost(api, names, since, until).catch((err) => {
      sites = reason(err);
      return new Map<string, Hourly>();
    }),
  ]);
  return { workers, hosts, ...(sites ? { sites } : {}) };
}

const hourlyOf = (app: WatchedApp, t: Traffic, worker: string): Hourly => {
  const hosts = app.hosts?.[worker];
  return hosts ? addUp(hosts.map((h) => t.hosts.get(h) ?? flat())) : (t.workers.get(worker) ?? flat());
};

export type Totals = { requests: number; errors: number };

/** Each app's requests and errors over any window. An app whose sites couldn't be read is left out, never zero. */
export async function totals(api: Api, apps: readonly WatchedApp[], since: number, until: number): Promise<Map<string, Totals>> {
  const t = await traffic(api, apps, since, until);
  return new Map(
    apps.filter((a) => !(t.sites && a.hosts)).map((a) => {
      const all = addUp(groupsOf(a.workers, t.workers.keys()).flatMap((g) => g.members.map((m) => hourlyOf(a, t, m))));
      return [a.id, { requests: sum(all.requests), errors: sum(all.errors) }];
    }),
  );
}

export async function gather(api: Api, apps: readonly WatchedApp[], env: Readonly<Record<string, unknown>>, now: number): Promise<Reading> {
  const problems: Problem[] = [];
  const scripts = [...new Set(apps.flatMap((a) => a.workers.filter((w) => !w.endsWith("*"))))];
  const [read, sizes, deploys, owns] = await Promise.all([
    traffic(api, apps, now - DAY_MS, now).catch((err) => {
      problems.push({ id: "requests", text: reason(err) });
      return undefined;
    }),
    databaseSizes(api).catch((err) => {
      problems.push({ id: "databases", text: reason(err) });
      return undefined;
    }),
    Promise.all(scripts.map(async (s) => [s, await lastDeploy(api, s).catch((err) => ({ problem: reason(err) }))] as const)),
    Promise.all(apps.map((a) => askOwn(a, env))),
  ]);
  if (read?.sites) problems.push({ id: "sites", text: read.sites });
  const limited = problems.some((p) => isLimit(p.text)) || deploys.some(([, d]) => d && "problem" in d && isLimit(d.problem));
  if (!read) return { problems, limited };
  const deployOf = new Map(deploys);
  return {
    problems,
    limited,
    health: {
      at: now,
      hours: hourStarts(now - 1),
      apps: apps.map((a, i): AppHealth => ({
        id: a.id,
        name: a.name,
        ...(a.site ? { site: a.site } : {}),
        workers: groupsOf(a.workers, read.workers.keys())
          .filter((g) => !(read.sites && a.hosts?.[g.name]))
          .map((g) => ({ ...g, hourly: addUp(g.members.map((m) => hourlyOf(a, read, m))), ...(g.many ? {} : { deploy: deployOf.get(g.name) }) })),
        databases: sizes
          ? groupsOf(a.databases ?? [], sizes.keys()).map((g) => ({
              ...g,
              bytes: g.members.some((m) => sizes.has(m)) || g.many ? sum(g.members.map((m) => sizes.get(m) ?? 0)) : null,
            }))
          : null,
        ...(owns[i] ? { own: owns[i] } : {}),
      })),
    },
  };
}

/** A config's apps with ids a command can carry, each once. */
export function watchedApps(apps: readonly WatchedApp[]): WatchedApp[] {
  const seen = new Set<string>();
  return apps.map((a) => ({ ...a, id: safeOpsId(a.id), name: sanitizeOpsText(a.name, 60, a.id) })).filter((a) => !seen.has(a.id) && seen.add(a.id));
}

export const requestsOf = (a: AppHealth) => sum(a.workers.flatMap((w) => w.hourly.requests));
export const errorsOf = (a: AppHealth) => sum(a.workers.flatMap((w) => w.hourly.errors));

/** An app is red when this share of its requests fail, and amber at this many errors. */
export const BAD_RATE = 0.01;
export const WARN_ERRORS = 100;
/** A jump: this many times the usual day, and enough requests that it matters. */
export const SURGE_TIMES = 5;
export const SURGE_FLOOR = 20_000;

/** The middle one of the days kept, once there are three. */
export function usualOf(days: readonly number[]): number | undefined {
  if (days.length < 3) return undefined;
  const sorted = [...days].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function isSurge(requests: number, usual: number | undefined): boolean {
  return !!usual && requests >= SURGE_FLOOR && requests >= SURGE_TIMES * usual;
}
