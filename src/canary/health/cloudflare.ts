/**
 * What Health asks Cloudflare: requests and errors per Worker, hour by hour (GraphQL Analytics), each
 * Worker's latest deployment, and D1 sizes. Read-only, with an account token (`CF_API_TOKEN`). Every
 * call throws when it fails; `gather.ts` keeps one failure from taking the rest with it.
 */
export type Api = { account: string; token: string; fetchFn?: typeof fetch };

const BASE = "https://api.cloudflare.com/client/v4";
const TIMEOUT_MS = 15_000;
export const HOUR_MS = 3_600_000;
/** 24 hours back from the middle of an hour touch 25 of them. */
const HOURS = 25;

type Problem = { message?: string };
type Answer = { success?: boolean; result?: unknown; data?: unknown; errors?: Problem[] | null };

async function ask(api: Api, path: string, body?: unknown): Promise<Answer> {
  const res = await (api.fetchFn ?? fetch)(`${BASE}${path}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${api.token}`, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const answer = (await res.json().catch(() => null)) as Answer | null;
  if (res.status === 429) throw new Error("HTTP 429: Cloudflare's rate limit is used up.");
  if (!res.ok || !answer || answer.success === false || answer.errors?.length) {
    throw new Error(answer?.errors?.[0]?.message || `Cloudflare answered HTTP ${res.status}.`);
  }
  return answer;
}

/** Requests and errors for each of the 24 hours up to the end of what was asked for. */
export type Hourly = { requests: number[]; errors: number[] };
export const flat = (): Hourly => ({ requests: Array<number>(HOURS).fill(0), errors: Array<number>(HOURS).fill(0) });

/** The start of each of the 24 hours up to `until`, oldest first; the last is the one `until` is in. */
export function hourStarts(until: number): number[] {
  const last = Math.floor(until / HOUR_MS) * HOUR_MS;
  return Array.from({ length: HOURS }, (_, i) => last - (HOURS - 1 - i) * HOUR_MS);
}

export function addUp(rows: readonly Hourly[]): Hourly {
  const out = flat();
  for (const r of rows) {
    for (let i = 0; i < HOURS; i++) {
      out.requests[i]! += r.requests[i] ?? 0;
      out.errors[i]! += r.errors[i] ?? 0;
    }
  }
  return out;
}

export const sum = (values: readonly number[]) => values.reduce((n, v) => n + v, 0);

/** Adds to one hour. What falls outside the first or last counts there. */
function put(into: Map<string, Hourly>, name: string | undefined, hour: string | undefined, first: number, add: Partial<Record<keyof Hourly, number>>) {
  const at = Date.parse(hour ?? "");
  if (!name || !Number.isFinite(at)) return;
  const i = Math.min(HOURS - 1, Math.max(0, Math.round((at - first) / HOUR_MS)));
  const row = into.get(name) ?? flat();
  row.requests[i]! += add.requests ?? 0;
  row.errors[i]! += add.errors ?? 0;
  into.set(name, row);
}

const iso = (ms: number) => new Date(ms).toISOString();

const BY_WORKER = `query ($account: String!, $since: Time!, $until: Time!) {
  viewer { accounts(filter: { accountTag: $account }) {
    workersInvocationsAdaptive(limit: 10000, filter: { datetime_geq: $since, datetime_lt: $until }) {
      sum { requests errors }
      dimensions { scriptName datetimeHour }
    }
  } }
}`;

/** Requests and errors per Worker. One with no requests isn't in it. */
export async function byWorker(api: Api, since: number, until: number): Promise<Map<string, Hourly>> {
  type Row = { sum?: { requests?: number; errors?: number }; dimensions?: { scriptName?: string; datetimeHour?: string } };
  const { data } = await ask(api, "/graphql", { query: BY_WORKER, variables: { account: api.account, since: iso(since), until: iso(until) } });
  const account = (data as { viewer?: { accounts?: { workersInvocationsAdaptive?: Row[] }[] } } | null)?.viewer?.accounts?.[0];
  if (!account) throw new Error("Cloudflare has no such account for this token.");
  const first = hourStarts(until - 1)[0]!;
  const out = new Map<string, Hourly>();
  for (const row of account.workersInvocationsAdaptive ?? []) put(out, row.dimensions?.scriptName, row.dimensions?.datetimeHour, first, row.sum ?? {});
  return out;
}

const BY_HOST = `query ($account: String!, $since: Time!, $until: Time!, $hosts: [string!]) {
  viewer { accounts(filter: { accountTag: $account }) {
    all: httpRequestsAdaptiveGroups(limit: 10000, filter: { datetime_geq: $since, datetime_lt: $until, clientRequestHTTPHost_in: $hosts }) {
      count
      dimensions { clientRequestHTTPHost datetimeHour }
    }
    failed: httpRequestsAdaptiveGroups(limit: 10000, filter: { datetime_geq: $since, datetime_lt: $until, clientRequestHTTPHost_in: $hosts, edgeResponseStatus_geq: 500 }) {
      count
      dimensions { clientRequestHTTPHost datetimeHour }
    }
  } }
}`;

/**
 * Requests per hostname, errors being 5xx answers: for a Worker that only serves static files, which
 * Cloudflare answers without running it.
 */
export async function byHost(api: Api, hosts: readonly string[], since: number, until: number): Promise<Map<string, Hourly>> {
  const out = new Map<string, Hourly>();
  if (hosts.length === 0) return out;
  type Row = { count?: number; dimensions?: { clientRequestHTTPHost?: string; datetimeHour?: string } };
  const { data } = await ask(api, "/graphql", { query: BY_HOST, variables: { account: api.account, since: iso(since), until: iso(until), hosts } });
  const account = (data as { viewer?: { accounts?: { all?: Row[]; failed?: Row[] }[] } } | null)?.viewer?.accounts?.[0];
  if (!account) throw new Error("Cloudflare has no such account for this token.");
  const first = hourStarts(until - 1)[0]!;
  for (const row of account.all ?? []) put(out, row.dimensions?.clientRequestHTTPHost, row.dimensions?.datetimeHour, first, { requests: row.count });
  for (const row of account.failed ?? []) put(out, row.dimensions?.clientRequestHTTPHost, row.dimensions?.datetimeHour, first, { errors: row.count });
  return out;
}

export type Deploy = { at: number; trigger?: string };

/** A Worker's latest deployment, and what made it: a deploy, a secret, a rollback. Null when it has none. */
export async function lastDeploy(api: Api, script: string): Promise<Deploy | null> {
  type Row = { created_on?: string; annotations?: Record<string, string> };
  const { result } = await ask(api, `/accounts/${api.account}/workers/scripts/${encodeURIComponent(script)}/deployments`);
  const rows = ((result as { deployments?: Row[] } | null)?.deployments ?? [])
    .map((d): Deploy => ({ at: Date.parse(d.created_on ?? ""), trigger: d.annotations?.["workers/triggered_by"] }))
    .filter((d) => Number.isFinite(d.at));
  return rows.sort((a, b) => b.at - a.at)[0] ?? null;
}

/** Every D1 database in the account with its size in bytes, by name. */
export async function databaseSizes(api: Api): Promise<Map<string, number>> {
  const { result } = await ask(api, `/accounts/${api.account}/d1/database?per_page=1000`);
  const rows = (Array.isArray(result) ? result : []) as { name?: string; file_size?: number }[];
  return new Map(rows.flatMap((d) => (d.name ? [[d.name, d.file_size ?? 0] as const] : [])));
}
