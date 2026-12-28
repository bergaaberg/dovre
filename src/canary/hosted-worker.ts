/**
 * Deployable hosted Cloudflare Worker entrypoint for the Dovre 2.0 canary (#695).
 * Wires Access auth, D1 persistence, GitHub/deploys reads, SKRIBB service binding,
 * unified 1C actions, and scheduled cron Web Push delivery.
 */
import { recentActions } from "../actions/deploys.ts";
import type { D1 } from "../db.ts";
import { sendPush, vapidOf } from "../push.ts";
import { createGhe, loadDeploys, type Deploy, type Ghe } from "../sources/ghe.ts";
import { createWorkspaceApp } from "./app.ts";
import { hostedAccessAuthFromEnv } from "./auth.ts";
import { createWorkspaceHost, type WorkspaceHost } from "./host.ts";
import { createHostedActionHandler } from "./hosted-actions.ts";
import type { ServiceBinding, ServiceEnvelope } from "./hosted.ts";
import { type AppOps, appsFromEnv, createAppsReader, launchpadContributions, type AppStatus } from "./launchpad.ts";
import { createNotifier } from "./notifications.ts";
import type { Pack } from "./pack.ts";
import { createMemoryKv, d1Kv, type KvStore } from "./persistence.ts";
import { composePlugins, type Plugin } from "./plugin.ts";
import { createDbPluginBundle } from "./plugins/db.ts";
import { parquetPlugin } from "./plugins/parquet.ts";
import { r2ParquetSource, type R2Bucket } from "./plugins/parquet-sources.ts";
import { createShellPrefs } from "./prefs.ts";
import { resolver } from "./resolve.ts";
import {
  adaptSkribbRpc,
  createSkribbClient,
  skribbCanaryPack,
  skribbContributions,
  type SkribbRpc,
  type SkribbSnapshot,
} from "./skribb.ts";
import { createTasksEngine, createTasksStore } from "./tasks.ts";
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
  /** Skribb's RPC `Ops` entrypoint, or anything that answers `/ops/*` over HTTP. */
  SKRIBB?: ServiceBinding | SkribbRpc;
  /** Optional R2 bucket exposed read-only through `parquetPlugin` when `parquetWasm` is set. */
  PARQUET_BUCKET?: R2Bucket;
  PARQUET_PREFIX?: string;
  /** Logs: the Cloudflare account whose Workers to read, and a token with Workers Observability: Read. */
  CF_ACCOUNT_ID?: string;
  CF_API_TOKEN?: string;
  OPS_JOBS?: string;
  SKRIBB_OPS_SECRET?: string;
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
  extraPacks?: (env: HostedBindings) => Promise<readonly Pack[]> | readonly Pack[];
  authOverrides?: Pick<NonNullable<Parameters<typeof hostedAccessAuthFromEnv>[1]>, "fetchFn" | "now" | "waitMs">;
  fetchFn?: typeof fetch;
  now?: () => number;
  refreshTtlMs?: number;
};

type Runtime = {
  app: ReturnType<typeof createWorkspaceApp>;
  host: WorkspaceHost;
  notifier: ReturnType<typeof createNotifier>;
  refreshAll: () => Promise<void>;
  maybeRevalidate: (ctx?: unknown) => void;
  skribbState: () => { envelope: ServiceEnvelope<SkribbSnapshot>; env: Record<string, string | undefined> };
};

const DEFAULT_REFRESH_TTL_MS = 60_000;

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

const stringsOf = (env: HostedBindings): Record<string, string | undefined> =>
  Object.fromEntries(Object.entries(env).filter(([, v]) => typeof v === "string")) as Record<string, string | undefined>;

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
  let runtimePromise: Promise<Runtime> | undefined;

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
    const envStrings = stringsOf(env);
    const { repos, owners } = parseRepos(env, opts.repos);
    const auth = hostedAccessAuthFromEnv(env, opts.authOverrides);
    const kv = env.KV ?? (env.DB ? d1Kv(env.DB, { now }) : createMemoryKv({ now }));
    const prefs = createShellPrefs(kv);
    const tasksStore = env.DB ? createTasksStore(env.DB, { kv, now }) : undefined;
    if (tasksStore) await tasksStore.migrate();

    const skribbClient = createSkribbClient({ binding: adaptSkribbRpc(env.SKRIBB, { now }), env: envStrings, now });
    let skribbCached: { data: SkribbSnapshot; fetchedAt: number } | undefined;
    let skribbEnvelope: ServiceEnvelope<SkribbSnapshot> = skribbClient.available
      ? { state: "offline", reason: "Loading initial snapshot." }
      : { state: "offline", reason: "SKRIBB service binding is not configured." };
    let customPacks: readonly Pack[] = opts.extraPacks ? await opts.extraPacks(env) : [];

    const refreshSkribb = async () => {
      if (!skribbClient.available) return;
      skribbEnvelope = await skribbClient.fetchSnapshot(skribbCached);
      if (skribbEnvelope.state === "ok") {
        skribbCached = { data: skribbEnvelope.data, fetchedAt: skribbEnvelope.fetchedAt };
      }
    };
    await refreshSkribb();

    const ghe = env.GITHUB_TOKEN
      ? createGhe({ host: env.GHE_HOST || "github.com", token: env.GITHUB_TOKEN, fetchFn: opts.fetchFn, now })
      : undefined;

    const host = await createWorkspaceHost({
      repos,
      owners,
      label: opts.label ?? env.CANARY_LABEL,
      timeZone: opts.timeZone ?? env.TZ_NAME ?? "UTC",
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
      extraPacks: () => [
        skribbCanaryPack({ runtime: "hosted", envelope: skribbEnvelope, env: envStrings, now: now(), readCustomer: skribbClient.fetchCustomer, readMailbox: skribbClient.fetchMailbox, readStatus: skribbClient.fetchStatus, readEmail: { email: skribbClient.fetchEmail, samples: skribbClient.fetchSamples, sample: skribbClient.fetchSample }, readPages: { live: skribbClient.fetchLive, visibility: skribbClient.fetchVisibility, ai: skribbClient.fetchAi, briefs: skribbClient.fetchBriefs } }),
        ...customPacks,
      ],
    });

    let lastRefreshAt = now();
    let inFlightRefresh: Promise<void> | undefined;

    const refreshAll = async () => {
      await refreshSkribb();
      if (opts.extraPacks) customPacks = await opts.extraPacks(env);
      await host.refresh();
      lastRefreshAt = now();
    };

    const maybeRevalidate = (ctx?: unknown) => {
      if (refreshTtlMs <= 0 || inFlightRefresh || now() - lastRefreshAt < refreshTtlMs) return;
      inFlightRefresh = refreshAll()
        .catch(() => {})
        .finally(() => {
          inFlightRefresh = undefined;
        });
      const waitUntil = (ctx as { waitUntil?(p: Promise<unknown>): void } | undefined)?.waitUntil;
      if (typeof waitUntil === "function") waitUntil.call(ctx, inFlightRefresh);
    };

    const actionHandler = createHostedActionHandler({
      owners,
      tasks: tasksStore,
      skribb: skribbClient,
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
    });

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
    );

    return {
      app,
      host,
      notifier: createNotifier({ engine }),
      refreshAll,
      maybeRevalidate,
      skribbState: () => ({ envelope: skribbEnvelope, env: envStrings }),
    };
  }

  const ensure = (env: HostedBindings): Promise<Runtime> => {
    if (!runtimePromise) {
      runtimePromise = init(env).catch((err) => {
        runtimePromise = undefined;
        throw err;
      });
    }
    return runtimePromise;
  };

  return {
    async fetch(request: Request, env: HostedBindings, ctx?: unknown): Promise<Response> {
      let rt: Runtime;
      try {
        rt = await ensure(env);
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
      _ctx?: unknown,
    ): Promise<{ refreshed: boolean; notified: number; delivered: number }> {
      const rt = await ensure(env);
      await rt.refreshAll();
      const s = rt.skribbState();
      const fresh = rt.notifier.observe([
        skribbContributions({ runtime: "hosted", envelope: s.envelope, env: s.env, now: now() }),
        launchpadContributions((rt.host.statuses().apps?.data as AppStatus[] | null) ?? [], now()),
      ]);
      const vapid = env.DB ? vapidOf(env) : null;
      let delivered = 0;
      if (env.DB && vapid && fresh.length > 0) {
        for (const note of fresh) {
          const report = await sendPush({ db: env.DB, vapid, fetchFn: opts.fetchFn }, note, { now: now() }).catch(() => ({
            sent: 0,
            failed: 1,
            dropped: 0,
            total: 0,
          }));
          delivered += report.sent;
        }
      }
      return { refreshed: true, notified: fresh.length, delivered };
    },
  };
}

/** @deprecated Use `HostedBindings`. */
export type HostedCanaryBindings = HostedBindings;
/** @deprecated Use `HostedWorkerOptions`. */
export type HostedCanaryWorkerOptions = HostedWorkerOptions;
/** @deprecated Use `createHostedWorker`. */
export const createHostedCanaryWorker = createHostedWorker;
