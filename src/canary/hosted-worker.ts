/**
 * Deployable hosted Cloudflare Worker entrypoint for the Dovre 2.0 canary (#695).
 * Wires Access auth, D1 persistence, GitHub/deploys reads, the instance's
 * own packs, unified 1C actions, and scheduled cron Web Push delivery.
 */
import { recentActions } from "../actions/deploys.ts";
import type { D1 } from "../db.ts";
import { vapidOf } from "../push.ts";
import { createGhe, loadDeploys, type Deploy, type Ghe } from "../sources/ghe.ts";
import { createWorkspaceApp } from "./app.ts";
import type { AnyPack } from "./contract.ts";
import { hostedAccessAuthFromEnv } from "./auth.ts";
import { createWorkspaceHost, type WorkspaceHost } from "./host.ts";
import { createHostedActionHandler } from "./hosted-actions.ts";
import { createInstancePacks, type InstancePackFactory, type InstancePacks, RESERVED } from "./instance.ts";
import { type AppOps, appsFromEnv, createAppsReader, launchpadContributions, type AppStatus } from "./launchpad.ts";
import { createPackRuntime, type PackRuntime } from "./pack-runtime.ts";
import { type Pack, viewFor } from "./pack.ts";
import { createMemoryKv, d1Kv, type KvStore } from "./persistence.ts";
import { composePlugins, type Plugin } from "./plugin.ts";
import { createDbPluginBundle } from "./plugins/db.ts";
import { parquetPlugin } from "./plugins/parquet.ts";
import { r2ParquetSource, type R2Bucket } from "./plugins/parquet-sources.ts";
import { createShellPrefs } from "./prefs.ts";
import { resolver } from "./resolve.ts";
import { createForgeService } from "./services.ts";
import { createSignals, type Signals } from "./signals.ts";
import { createTasksEngine, createTasksStore, isOpenTask } from "./tasks.ts";
import { createLogsReader, searchLogs, workerLogsPlugin } from "./worker-logs.ts";

export type HostedBindings = {
  DB?: D1;
  KV?: KvStore;
  CF_ACCESS_TEAM?: string;
  CF_ACCESS_AUD?: string;
  AUTH_ISSUER?: string;
  AUTH_AUD?: string;
  AUTH_JWKS_URL?: string;
  ALLOWED_EMAILS?: string;
  WORKERS_DEV_HOST?: string;
  GHE_HOST?: string;
  GHE_ORG?: string;
  GITHUB_USER?: string;
  GITHUB_TOKEN?: string;
  REPO_OWNERS?: string;
  CANARY_REPOS?: string;
  /** Optional R2 bucket exposed read-only through `parquetPlugin` when `parquetWasm` is set. */
  PARQUET_BUCKET?: R2Bucket;
  PARQUET_PREFIX?: string;
  /** Logs: the Cloudflare account whose Workers to read, and a token with Workers Observability: Read. */
  CF_ACCOUNT_ID?: string;
  CF_API_TOKEN?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  TZ_NAME?: string;
  CANARY_LABEL?: string;
  /** Launchpad's apps: a service binding to an app's `Ops` entrypoint, or `APP_<NAME>_URL` and `APP_<NAME>_TOKEN`. */
  [app: `APP_${string}`]: AppOps | string | undefined;
};

export type HostedWorkerOptions = {
  wasm: WebAssembly.Module;
  /** Optional standalone `tasks.wasm` attachment module. */
  tasksWasm?: WebAssembly.Module;
  /**
   * Optional `db.wasm`: adds the read-only Database pack and SQL runner over this instance's own `DB`,
   * and nothing else's. `tableWasm` adds the runner's safe CSV.
   */
  dbWasm?: WebAssembly.Module;
  tableWasm?: WebAssembly.Module;
  /**
   * Optional `parquet.wasm`: adds the read-only Parquet explorer pack over `env.PARQUET_BUCKET`,
   * and nothing else's. `tableWasm` adds Safe CSV export.
   */
  parquetWasm?: WebAssembly.Module;
  /** Optional Plugins contributing SSR surfaces (markdown, diff, terminal, sql, parquet) and/or packs. */
  plugins?: readonly Plugin[];
  repos?: readonly string[];
  label?: string;
  timeZone?: string;
  /**
   * The instance's own packs, with their reads, actions and what they push: written to `contract.ts`,
   * or as factories that build core's `Pack` themselves (docs/CANARY-SDK.md).
   */
  packs?: readonly (InstancePackFactory | AnyPack)[];
  /** Read-only packs, built anew on every refresh. */
  extraPacks?: (env: HostedBindings) => Promise<readonly Pack[]> | readonly Pack[];
  authOverrides?: Pick<NonNullable<Parameters<typeof hostedAccessAuthFromEnv>[1]>, "fetchFn" | "now" | "waitMs">;
  fetchFn?: typeof fetch;
  now?: () => number;
  refreshTtlMs?: number;
};

type Runtime = {
  app: ReturnType<typeof createWorkspaceApp>;
  host: WorkspaceHost;
  signals?: Signals;
  openTasks: () => Promise<number | undefined>;
  refreshAll: () => Promise<void>;
  maybeRevalidate: (ctx?: unknown) => void;
  instance: InstancePacks;
  outside: PackRuntime;
};

const DEFAULT_REFRESH_TTL_MS = 60_000;
/** The first page waits for every source, so a pack's that hangs is given up on. */
const PACK_SOURCE_MS = 15_000;
/** Longer than Cloudflare lets work go on after its request (30 s), so a refresh this old was cut off. */
const ABANDONED_MS = 60_000;

/** Lets `work` finish after its request has been answered, or its visitor has left. */
function keepGoing(ctx: unknown, work: Promise<unknown>): void {
  const c = ctx as { waitUntil?(p: Promise<unknown>): void } | undefined;
  if (typeof c?.waitUntil === "function") c.waitUntil(work);
}

type RawCommit = { sha?: string; commit?: { message?: string; author?: { date?: string } } };
type RawCommitDetail = { files?: { filename?: unknown; status?: unknown; patch?: unknown }[] };

async function loadGitHubCommitDiff(ghe: Ghe, repo: string, sha: string): Promise<string | undefined> {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) return undefined;
  try {
    const detail = await ghe.rest<RawCommitDetail>(`/repos/${repo}/commits/${sha}`);
    if (!Array.isArray(detail?.files) || detail.files.length === 0) return undefined;
    const chunks: string[] = [];
    let len = 0;
    for (const f of detail.files) {
      if (len >= 15_000) break;
      const name = typeof f?.filename === "string" ? f.filename.replace(/[\x00-\x1f\x7f]/g, "").trim() : "";
      if (!name) continue;
      let chunk = "";
      if (typeof f.patch === "string" && f.patch.trim()) {
        chunk = `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n${f.patch.replace(/\r\n/g, "\n")}`;
      } else if (f.status === "modified" || f.status === "added" || f.status === "removed") {
        chunk = `diff --git a/${name} b/${name}\nBinary files a/${name} and b/${name} differ`;
      }
      if (!chunk) continue;
      const piece = chunk.slice(0, 15_000 - len);
      chunks.push(piece);
      len += piece.length + 1;
    }
    return chunks.length > 0 ? chunks.join("\n") : undefined;
  } catch {
    return undefined;
  }
}

async function loadGitHubCommits(ghe: Ghe, repo: string): Promise<string> {
  const rows = await ghe.rest<RawCommit[]>(`/repos/${repo}/commits?per_page=15`);
  if (!Array.isArray(rows)) return "";
  const parts: string[] = [];
  for (const row of rows) {
    const sha = typeof row.sha === "string" ? row.sha.toLowerCase() : "";
    const subject = (row.commit?.message ?? "").split(/\r?\n/, 1)[0]?.replaceAll("\0", " ").trim() ?? "";
    const ms = row.commit?.author?.date ? Date.parse(row.commit.author.date) : NaN;
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha) || !Number.isFinite(ms)) continue;
    parts.push(sha, String(Math.floor(ms / 1000)), subject);
  }
  return parts.length > 0 ? parts.join("\0") + "\0" : "";
}

function parseRepos(env: HostedBindings, fallback?: readonly string[]): { repos: string[]; owners: string } {
  const fromEnv = (env.CANARY_REPOS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+$/i.test(s));
  const rawRepos = fromEnv.length > 0 ? fromEnv : fallback?.length ? [...fallback] : ["local/canary"];
  const repos = [...new Set(rawRepos.map((r) => r.trim().toLowerCase()))];
  const explicitOwners = (env.REPO_OWNERS ?? env.GHE_ORG ?? env.GITHUB_USER ?? "").trim();
  const owners = explicitOwners || [...new Set(repos.map((r) => r.split("/")[0]!))].join(",");
  return { repos, owners };
}

export function createHostedWorker(opts: HostedWorkerOptions) {
  const now = opts.now ?? Date.now;
  const refreshTtlMs = opts.refreshTtlMs ?? DEFAULT_REFRESH_TTL_MS;
  // Only what has finished is kept between requests, never a promise: one started by a request that has
  // since ended (its visitor left) never settles, and everyone who waits on it is stuck.
  let runtime: Runtime | undefined;

  async function init(env: HostedBindings): Promise<Runtime> {
    const engine = resolver(opts.wasm);
    const tasksEngine = opts.tasksWasm ? createTasksEngine(opts.tasksWasm) : undefined;
    const dbBundle = opts.dbWasm && env.DB
      ? createDbPluginBundle({ wasm: opts.dbWasm, db: env.DB, tableWasm: opts.tableWasm })
      : undefined;
    const parquetPlg = opts.parquetWasm && env.PARQUET_BUCKET
      ? parquetPlugin({
          wasm: opts.parquetWasm,
          source: r2ParquetSource(env.PARQUET_BUCKET, { prefix: env.PARQUET_PREFIX }),
          tableWasm: opts.tableWasm,
        })
      : undefined;
    const extraPlugins: Plugin[] = [...(opts.plugins ?? [])];
    if (dbBundle) extraPlugins.push(dbBundle.plugin);
    if (parquetPlg) extraPlugins.push(parquetPlg);
    const logs = env.CF_ACCOUNT_ID || env.CF_API_TOKEN
      ? createLogsReader({ account: env.CF_ACCOUNT_ID, token: env.CF_API_TOKEN, fetchFn: opts.fetchFn, now })
      : undefined;
    if (logs) extraPlugins.push(workerLogsPlugin(logs, { timeZone: opts.timeZone ?? env.TZ_NAME }));
    const plugins = extraPlugins.length > 0 ? extraPlugins : undefined;
    const { repos, owners } = parseRepos(env, opts.repos);
    const auth = hostedAccessAuthFromEnv(env, opts.authOverrides);
    const kv = env.KV ?? (env.DB ? d1Kv(env.DB, { now }) : createMemoryKv({ now }));
    const prefs = createShellPrefs(kv);
    const tasksStore = env.DB ? createTasksStore(env.DB, { kv, now }) : undefined;
    if (tasksStore) await tasksStore.migrate();

    const instance = createInstancePacks((opts.packs ?? []).filter((p) => typeof p === "function"), { env, now });
    let customPacks: readonly Pack[] = opts.extraPacks ? await opts.extraPacks(env) : [];
    const timeZone = opts.timeZone ?? env.TZ_NAME ?? "UTC";
    const vapid = vapidOf(env);
    const signals = env.DB
      ? createSignals({ db: env.DB, vapid, timeZone, now, fetchFn: opts.fetchFn, opens: (command) => Boolean(viewFor(host.current(), command)) })
      : undefined;
    await Promise.all([instance.refresh(), signals?.load()]);

    const ghe = env.GITHUB_TOKEN
      ? createGhe({ host: env.GHE_HOST || "github.com", token: env.GITHUB_TOKEN, fetchFn: opts.fetchFn, now })
      : undefined;

    const outside = await createPackRuntime({
      packs: (opts.packs ?? []).filter((p) => typeof p !== "function"),
      runtime: "hosted",
      // A pack's settings are vars and secrets. A binding isn't text, and none of theirs.
      env: Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => typeof e[1] === "string")),
      db: env.DB,
      kv,
      services: ghe ? { forge: createForgeService({ github: ghe, host: env.GHE_HOST || "github.com", owners }) } : {},
      reserved: RESERVED,
      sourceMs: PACK_SOURCE_MS,
      now,
    });

    const host = await createWorkspaceHost({
      packs: outside,
      repos,
      owners,
      label: opts.label ?? env.CANARY_LABEL,
      timeZone,
      now,
      engine,
      tasksEngine,
      plugins,
      github: ghe,
      viewerLogin: env.GITHUB_USER,
      loadCommits: ghe ? (repo) => loadGitHubCommits(ghe, repo) : undefined,
      loadCommitDiff: ghe ? (repo, sha) => loadGitHubCommitDiff(ghe, repo, sha) : undefined,
      loadDeploys: ghe ? (rs) => loadDeploys(ghe, [...rs]) : undefined,
      loadDeployLog: env.DB ? () => recentActions(env.DB!, 20).catch(() => []) : undefined,
      approveDeploys: Boolean(ghe && env.DB),
      loadTasks: tasksStore ? () => tasksStore.list("") : undefined,
      apps: createAppsReader(appsFromEnv(env, opts.fetchFn), { now }),
      refreshActionEnabled: true,
      rexControlEnabled: false,
      shareReads: false,
      extraPacks: () => [...(signals ? [signals.pack()] : []), ...instance.packs(), ...customPacks],
      muted: signals?.muted,
    });

    let lastRefreshAt = now();
    let refreshingSince: number | undefined;

    const refreshAll = async () => {
      await Promise.all([instance.refresh(), signals?.load()]);
      if (opts.extraPacks) customPacks = await opts.extraPacks(env);
      await host.refresh();
      lastRefreshAt = now();
    };

    const maybeRevalidate = (ctx?: unknown) => {
      const at = now();
      if (refreshTtlMs <= 0 || at - lastRefreshAt < refreshTtlMs) return;
      // One at a time, but one that was cut off never says so.
      if (refreshingSince !== undefined && at - refreshingSince < ABANDONED_MS) return;
      refreshingSince = at;
      keepGoing(ctx, refreshAll()
        .catch(() => {})
        .finally(() => {
          if (refreshingSince === at) refreshingSince = undefined;
        }));
    };

    const actionHandler = outside.handler((id) => host.refresh(id), createHostedActionHandler({
      owners,
      tasks: tasksStore,
      instance: instance.handlerFor,
      signals: signals?.act,
      database: dbBundle?.handleAction,
      logs: logs ? searchLogs : undefined,
      deploys: ghe && env.DB
        ? {
            ghe,
            db: env.DB,
            list: () => ((host.statuses().deploys?.data as { deploys?: Deploy[] } | null)?.deploys ?? []),
          }
        : undefined,
      now,
      onMutate: refreshAll,
    }));

    const app = createWorkspaceApp(
      engine,
      auth,
      host.current(),
      undefined,
      { db: env.DB, handle: actionHandler },
      host,
      prefs,
      plugins?.length ? composePlugins(plugins).surfaces : undefined,
      plugins,
      env.DB ? { db: env.DB, vapid, fetchFn: opts.fetchFn } : undefined,
    );

    return {
      app,
      host,
      signals,
      openTasks: async () => (await tasksStore?.list(""))?.tasks.filter(isOpenTask).length,
      refreshAll,
      maybeRevalidate,
      instance,
      outside,
    };
  }

  /** Requests that come before the first start-up is done each do their own, and the first to finish is kept. */
  const ensure = async (env: HostedBindings, ctx?: unknown): Promise<Runtime> => {
    if (runtime) return runtime;
    const starting = init(env).then((rt) => (runtime ??= rt));
    keepGoing(ctx, starting.catch(() => {}));
    return starting;
  };

  return {
    async fetch(request: Request, env: HostedBindings, ctx?: unknown): Promise<Response> {
      let rt: Runtime;
      try {
        rt = await ensure(env, ctx);
      } catch (err) {
        // Nobody is signed in yet at this point, so say no more than that; the next request starts afresh.
        console.error("Start-up failed:", err);
        return new Response("Dovre couldn't start. Reload to try again.", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Retry-After": "5" },
        });
      }
      rt.maybeRevalidate(ctx);
      return rt.app.fetch(request);
    },
    async scheduled(
      _event: unknown,
      env: HostedBindings,
      ctx?: unknown,
    ): Promise<{ refreshed: boolean; notified: number; delivered: number }> {
      const rt = await ensure(env, ctx);
      await rt.refreshAll();
      if (!rt.signals) return { refreshed: true, notified: 0, delivered: 0 };
      const apps = rt.host.statuses().apps;
      const rang = await rt.signals.run([
        ...rt.instance.contributions(),
        ...rt.outside.shared(rt.host.statuses(), now()),
        { ...launchpadContributions((apps?.data as AppStatus[] | null) ?? [], now()), ...(apps?.error ? { stale: true } : {}) },
      ], rt.openTasks);
      // The open pages show what was just raised or cleared, without another round of reads.
      await rt.host.refresh("tasks");
      return { refreshed: true, ...rang };
    },
  };
}

/** @deprecated Use `HostedBindings`. */
export type HostedCanaryBindings = HostedBindings;
/** @deprecated Use `HostedWorkerOptions`. */
export type HostedCanaryWorkerOptions = HostedWorkerOptions;
/** @deprecated Use `createHostedWorker`. */
export const createHostedCanaryWorker = createHostedWorker;
