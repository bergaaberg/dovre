/**
 * Dovre 2.0 on your own machine, for an instance: its packs, its checkouts and its code host, with
 * nothing made up. (`scripts/canary-live.ts` is the harness for trying core itself, with samples.)
 *
 * What isn't set up isn't shown: no token, no pull requests or deploys; no `rex`, no agents.
 * Without any repo to follow it still starts, with a Setup page that says what's missing.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { serve } from "@hono/node-server";
import { isLocal } from "../access.ts";
import { recentActions } from "../actions/deploys.ts";
import { checkouts as checkoutsIn } from "../checkouts.ts";
import { type D1, openDb } from "../db.ts";
import { createGhe, type Deploy, loadDeploys, viewer as whoIs } from "../sources/ghe.ts";
import type { ActionConfig } from "./actions.ts";
import { createWorkspaceApp } from "./app.ts";
import { installedAgents, rexBridge, takesTools } from "../bridge/rex.ts";
import { gitCommitDiff, gitLog } from "./checkout-git.ts";
import type { AgentHarness } from "./agents.ts";
import type { AnyPack } from "./contract.ts";
import { type CheckoutTarget, createWorkspaceHost } from "./host.ts";
import { createHostedActionHandler } from "./hosted-actions.ts";
import { RESERVED } from "./instance.ts";
import { createPackRuntime } from "./pack-runtime.ts";
import { createAgentTools } from "./agent-tools.ts";
import { type AgentBridge, createLocalAgents } from "./local-agents.ts";
import { createRexSession } from "./rex-session.ts";
import { createRunKeys } from "./run-keys.ts";
import { d1Kv } from "./persistence.ts";
import { plainPage } from "./plain-page.ts";
import { defaultSurfacePlugins } from "./plugins.ts";
import { createShellPrefs } from "./prefs.ts";
import { type CommandEngine, resolver } from "./resolve.ts";
import { createForgeService } from "./services.ts";
import { setupPack } from "./setup.ts";
import { createTasksEngine, createTasksStore, type TasksEngine } from "./tasks.ts";
import { createTasksApp } from "./tasks/app.ts";

export type LocalOptions = {
  packs: readonly AnyPack[];
  /** Whose repos it follows, separated by commas. */
  owners: string;
  /** The code host: github.com, or a GitHub Enterprise one. */
  forgeHost?: string;
  /** Without one, nothing is read from the code host. It's sent to `forgeHost` only. */
  forgeToken?: string;
  /** The folder with the checkouts. */
  codeDir: string;
  /** The repos to read pull requests, issues and deploys from; the checkouts used last otherwise. */
  repos?: readonly string[];
  /**
   * Shows agents running in Rex, and starts them there; without it there are none. Which Rex session is
   * chosen on the Agents page. Only the agents on the PATH are offered.
   *
   * `toolsCli`: the command agents reach Dovre's tools with, for a machine where they can't be given an MCP
   * server. It's run as `<toolsCli> <tool> --<argument> <value>`, and calls `DOVRE_MCP_URL` with the key in
   * the file `DOVRE_MCP_TOKEN_FILE`.
   */
  rex?: { client?: string; agents?: readonly AgentHarness[]; bridge?: AgentBridge; toolsCli?: string };
  /** The packs' settings. */
  env?: Record<string, string | undefined>;
  /** Its own database file; in memory without one. Never one an older Dovre uses. */
  dbPath?: string;
  /** What /login takes, for the cookie. */
  token: string;
  /** The address it's served at, for a sign-in that has to come back. */
  port: number;
  label?: string;
  timeZone?: string;
  refreshMs?: number;
  fetchFn?: typeof fetch;
  now?: () => number;
  log?: (line: string) => void;
  /** For tests, instead of the Rust-built one. */
  engine?: CommandEngine;
};

/** Reading a repo takes a few calls, and one more for each open pull request. */
const MAX_REPOS = 12;
/** Longest a pack's source may read, so one that hangs can't keep Dovre from starting. */
const PACK_SOURCE_MS = 60_000;
const WASM = join(import.meta.dirname, "..", "..", "dist", "canary");
/** Who the person at the machine is, as `auth.ts` calls them. */
const ME = "local";

const wasm = (name: string) => {
  const file = join(WASM, `${name}.wasm`);
  return existsSync(file) ? new WebAssembly.Module(readFileSync(file)) : undefined;
};

function engines(): { engine: CommandEngine; tasksEngine?: TasksEngine } {
  const resolve = wasm("resolve");
  if (!resolve) throw new Error("Dovre 2.0 isn't built. Run `pnpm canary:build` in its checkout (it needs Rust).");
  const tasks = wasm("tasks");
  return { engine: resolver(resolve), ...(tasks ? { tasksEngine: createTasksEngine(tasks) } : {}) };
}

/** When Git last changed something in a checkout: a commit, a switch, a staged file. */
function usedAt(cwd: string): number {
  try {
    return statSync(join(cwd, ".git", "index")).mtimeMs;
  } catch {
    return 0;
  }
}

/** One checkout a repo: its main one, under the folder's name for it. The one used last comes first. */
function checkoutTargets(opts: LocalOptions, host: string): CheckoutTarget[] {
  const byRepo = new Map<string, CheckoutTarget>();
  for (const c of checkoutsIn(opts.codeDir, host, opts.owners)) {
    const repo = c.repo.toLowerCase();
    if (!byRepo.has(repo)) byRepo.set(repo, { repo, cwd: join(opts.codeDir, c.dir), label: c.dir });
  }
  return [...byRepo.values()].map((c) => ({ c, at: usedAt(c.cwd) })).sort((a, b) => b.at - a.at).map(({ c }) => c);
}

export async function createLocalWorkspace(opts: LocalOptions) {
  const now = opts.now ?? Date.now;
  const log = opts.log ?? ((line: string) => console.error(line));
  const forgeHost = opts.forgeHost || "github.com";
  const { engine, tasksEngine } = opts.engine ? { engine: opts.engine, tasksEngine: undefined } : engines();
  const checkouts = checkoutTargets(opts, forgeHost);
  const all = opts.repos?.length ? opts.repos.map((r) => r.toLowerCase()) : checkouts.map((c) => c.repo);
  const setup = all.length
    ? undefined
    : setupPack({ owners: opts.owners, forgeHost, signedIn: Boolean(opts.forgeToken), codeDir: opts.codeDir, codeDirExists: existsSync(opts.codeDir), since: now() });
  if (setup) log(`No checkouts of ${opts.owners || "(no owners set)"} on ${forgeHost} in ${opts.codeDir}. The Setup page says what to do.`);
  const repos = all.slice(0, MAX_REPOS);
  if (repos.length < all.length) log(`Following ${repos.length} of ${all.length} repos: ${repos.join(", ")}.`);

  if (opts.dbPath) mkdirSync(dirname(opts.dbPath), { recursive: true });
  const db: D1 = openDb({ path: opts.dbPath ?? ":memory:" }).DB;
  const kv = d1Kv(db, { now });
  const tasks = createTasksStore(db, { kv, now });
  await tasks.migrate();

  const fetchFn: typeof fetch = opts.fetchFn ?? ((url, init) => fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(8000) }));
  const ghe = opts.forgeToken ? createGhe({ host: forgeHost, token: opts.forgeToken, fetchFn, now }) : undefined;
  const login = ghe
    ? await whoIs(ghe).then((u) => u.login, (err: Error) => void log(`${forgeHost} didn't say who you are: ${err.message}`))
    : undefined;
  const origin = `http://127.0.0.1:${opts.port}`;

  const packs = await createPackRuntime({
    packs: opts.packs,
    runtime: "local",
    env: opts.env,
    db,
    kv,
    services: {
      ...(ghe ? { forge: createForgeService({ github: ghe, host: forgeHost, owners: opts.owners }) } : {}),
      checkouts: { list: async () => checkouts.map((c) => ({ repo: c.repo, label: c.label ?? c.repo })) },
    },
    reserved: RESERVED,
    callbackBase: `${origin}/callback`,
    ingestBase: `${origin}/ingest`,
    takesFiles: true,
    runsApps: true,
    sourceMs: PACK_SOURCE_MS,
    now,
    log,
  });

  const keys = opts.rex && !setup
    ? await createRunKeys({ db, dir: opts.dbPath ? join(dirname(opts.dbPath), "run-keys") : mkdtempSync(join(tmpdir(), "dovre-run-keys-")), url: `${origin}/mcp`, cli: Boolean(opts.rex.toolsCli), now })
    : undefined;
  const toolsCli = opts.rex?.toolsCli;
  const taskTools = (harness: string) => (toolsCli ? { command: toolsCli } : takesTools(harness));
  const rexSession = await createRexSession(kv);
  const agents = opts.rex && keys
    ? createLocalAgents({
        bridge: opts.rex.bridge ?? rexBridge({ codeDir: opts.codeDir, owners: opts.owners, session: rexSession.names, client: opts.rex.client, host: forgeHost }),
        session: rexSession,
        installed: opts.rex.agents ?? installedAgents(),
        checkouts,
        tasks,
        viewer: ME,
        tools: { url: `${origin}/mcp`, keys, cli: Boolean(toolsCli) },
        changed: () => void host.refresh("agents").catch((err) => log(`Agents: ${err instanceof Error ? err.message : String(err)}`)),
        now,
      })
    : undefined;
  if (agents && !agents.installed.length) log("No agents on the PATH (claude, codex or agy), so none can be started.");

  const tasksApp = await createTasksApp({
    store: tasks,
    viewer: ME,
    owners: opts.owners,
    repos,
    timeZone: opts.timeZone,
    ...(agents ? { launchRex: agents.launchTask, harnesses: agents.installed, taskTools } : {}),
    refresh: async (started) => void (await Promise.all([host.refresh("tasks"), ...(started ? [host.refresh("agents")] : [])])),
    now,
    log,
  });

  const host = await createWorkspaceHost({
    packs,
    repos,
    ...(setup ? { allowNoRepos: true, extraPacks: () => [setup] } : {}),
    owners: opts.owners,
    checkouts: checkouts.filter((c) => repos.includes(c.repo)),
    viewer: ME,
    ...(login ? { viewerLogin: login } : {}),
    loadGit: (c) => gitLog(c.cwd),
    loadCommitDiff: async (repo, sha) => {
      const at = checkouts.find((c) => c.repo === repo);
      return at ? gitCommitDiff(at.cwd, sha) : undefined;
    },
    github: setup ? undefined : ghe,
    loadDeploys: ghe && !setup ? (rs) => loadDeploys(ghe, [...rs]) : undefined,
    loadDeployLog: () => recentActions(db, 20).catch(() => []),
    approveDeploys: Boolean(ghe),
    loadTasks: () => tasks.list(ME),
    refreshActionEnabled: true,
    loadSessions: agents?.load,
    rexAgents: agents?.installed,
    rexControlEnabled: Boolean(agents?.installed.length),
    ...(agents ? { rexSession: { shown: agents.shown, fresh: agents.choice } } : {}),
    refreshMs: opts.refreshMs ?? 0,
    timeZone: opts.timeZone,
    label: opts.label ?? (setup ? "No repos yet" : undefined),
    engine,
    tasksEngine,
    tasksApp: tasksApp.shown,
    now,
  });

  const act = createHostedActionHandler({
    owners: opts.owners,
    tasks,
    ...(agents ? { agents: { launchRex: agents.launchTask, harnesses: agents.installed, taskTools } } : {}),
    deploys: ghe
      ? { ghe, db, list: () => (host.statuses().deploys?.data as { deploys?: Deploy[] } | null)?.deploys ?? [] }
      : undefined,
    onMutate: () => host.refresh(),
    now,
  });
  const handle = packs.handler((id) => host.refresh(id), async (input, descriptor, view) => {
    if (!agents || !input.op.startsWith("agents.")) return act(input, descriptor, view);
    const res = await agents.act(input, host.activeCheckout());
    await host.refresh("agents");
    return res;
  });
  const plugins = opts.engine
    ? []
    : defaultSurfacePlugins({ markdown: wasm("markdown"), diff: wasm("diff"), logs: wasm("logs"), db: wasm("db"), json: wasm("json") });
  // An instance's pack can't be called "tasks" (`RESERVED`), so these never hide one.
  const apps: ActionConfig["apps"] = {
    file: (id, name) => (id === "tasks" ? tasksApp.file(name) : packs.appFile(id, name)),
    call: (id, name, request, done) => (id === "tasks" ? tasksApp.call(name, request, done) : packs.call(id, name, request, (source) => host.refresh(source), done)),
  };
  const app = createWorkspaceApp(engine, opts.token, host.current(), undefined, { db, handle, files: (id, name, request) => packs.file(id, name, request, (source) => host.refresh(source)), apps }, host, createShellPrefs(kv), undefined, plugins);

  const agentTools = keys && createAgentTools({ store: tasks, keys, db, engine, forgeHost, timeZone: opts.timeZone, refresh: () => host.refresh("tasks"), now, log });

  /**
   * A sign-in coming back from another site. The browser leaves Dovre's cookie out of that request,
   * so nobody is signed in here: what it carries is the pack's to check, and the answer says no more
   * than whether it went well. When it did, the page goes on to the pack's, and that request, coming
   * from Dovre itself, has the cookie.
   */
  async function callback(request: Request, id: string): Promise<Response> {
    const url = new URL(request.url);
    const res = await packs.callback(id, Object.fromEntries(url.searchParams), (source) => host.refresh(source));
    const headers = {
      "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    };
    if (!res) return new Response("Not found", { status: 404 });
    const query = new URLSearchParams({ q: `packs ${id}`, ...(res.ok ? { act: "ok", msg: res.message.slice(0, 200) } : {}) });
    const body = plainPage({ title: res.ok ? "Signed in" : "That didn't work", text: res.message, link: { href: `/?${query}`, label: "Back to Dovre" }, then: res.ok });
    return new Response(String(body), { status: res.ok ? 200 : 400, headers });
  }

  return {
    host,
    db,
    login: `${origin}/login?tk=${opts.token}`,
    async fetch(request: Request): Promise<Response> {
      const { pathname } = new URL(request.url);
      const id = /^\/callback\/([a-z][a-z0-9-]*)$/.exec(pathname)?.[1];
      if (id && request.method === "GET" && isLocal(request)) return callback(request, id);
      // An app that sends has a token of its own instead of the cookie (`pack-ingest.ts`).
      const sent = /^\/ingest\/([a-z][a-z0-9-]*)\/(.+)$/.exec(pathname);
      if (sent && request.method === "POST" && isLocal(request)) return (await packs.ingest(sent[1]!, sent[2]!, request)) ?? new Response("Not found", { status: 404 });
      // An agent on a task has that run's key (`agent-tools.ts`).
      if (pathname === "/mcp" && agentTools) return agentTools(request);
      return app.fetch(request);
    },
  };
}

/** Serves it on 127.0.0.1 only, reading again every other minute. */
export async function startLocal(opts: LocalOptions) {
  const local = await createLocalWorkspace({ refreshMs: 120_000, ...opts });
  const server = serve({ fetch: local.fetch, hostname: "127.0.0.1", port: opts.port });
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  local.host.start();
  return {
    ...local,
    close: () => {
      local.host.stop();
      server.close();
    },
  };
}
