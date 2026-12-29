/**
 * Unified Node-only live test harness for the Dovre 2.0 canary (#672, #684).
 *
 * Connects `createWorkspaceHost()` with real local Git checkouts, SQLite-backed
 * `tasks`, live Rex + Claude/Codex transcript tailing (when `DOVRE_REX_SESSION`
 * is set), live GitHub Actions deploys (opt-in `DOVRE_APPROVE_DEPLOYS=1` writes),
 * a `pulse` chart showcase pack, and confirmed `POST /act` handling.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Logged } from "../src/actions/deploys.ts";
import { rexBridge } from "../src/bridge/rex.ts";
import type { ActionConfig } from "../src/canary/actions.ts";
import type { AgentHarness, AgentSessionRecord } from "../src/canary/agents.ts";
import { appsFromEnv, createAppsReader } from "../src/canary/launchpad.ts";
import { createWorkspaceHost, type CheckoutTarget } from "../src/canary/host.ts";
import type { Pack } from "../src/canary/pack.ts";
import { createMemoryKv } from "../src/canary/persistence.ts";
import { createPackRuntime } from "../src/canary/pack-runtime.ts";
import { createForgeService } from "../src/canary/services.ts";
import { createDbPluginBundle, parquetPlugin, type Plugin } from "../src/canary/plugins.ts";
import { dirParquetSource } from "../src/canary/plugins/parquet-fs.ts";
import type { CommandEngine } from "../src/canary/resolve.ts";
import { createTasksStore, executeTaskAction, type TasksEngine } from "../src/canary/tasks.ts";
import { openDb } from "../src/db.ts";
import { createGhe } from "../src/sources/ghe.ts";
import { loadOutsidePacks, packPaths } from "./canary-packs.ts";
import { decideLiveDeploy, loadLiveDeploys, loadLiveSessions, sampleSessions } from "./canary-live-sources.ts";

const GITHUB_ORIGIN_RE = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+)$/i;

function repoFromDir(dir: string): string | undefined {
  try {
    const raw = execFileSync("git", ["-C", dir, "config", "--get", "remote.origin.url"], {
      encoding: "utf8",
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const match = GITHUB_ORIGIN_RE.exec(raw);
    return match ? match[1].replace(/\.git$/i, "").toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

function discoverCheckouts(): { checkouts: CheckoutTarget[]; owner: string } {
  const cwd = realpathSync(process.cwd());
  const currentRepo = repoFromDir(cwd) ?? "local/dovre";
  const owner = currentRepo.split("/")[0] || "local";
  const checkouts: CheckoutTarget[] = [{ repo: currentRepo, cwd, label: currentRepo.split("/")[1] }];
  try {
    for (const entry of readdirSync(dirname(cwd), { withFileTypes: true })) {
      if (checkouts.length >= 5) break;
      if (!entry.isDirectory()) continue;
      const full = join(dirname(cwd), entry.name);
      if (full === cwd || !existsSync(join(full, ".git"))) continue;
      const repo = repoFromDir(full);
      if (!repo || repo.split("/")[0] !== owner || checkouts.some((c) => c.repo === repo)) continue;
      checkouts.push({ repo, cwd: realpathSync(full), label: repo.split("/")[1] });
    }
  } catch {
    // Keep only cwd when sibling scan isn't permitted.
  }
  return { checkouts, owner };
}

function gitLog(checkout: CheckoutTarget): string {
  try {
    return execFileSync(
      "git",
      ["-C", checkout.cwd, "--no-lazy-fetch", "log", "--no-show-signature", "--no-notes", "--no-patch", "-30", "-z", "--format=%H%x00%ct%x00%s", "HEAD"],
      { encoding: "utf8", timeout: 5000 },
    );
  } catch {
    throw new Error("Could not read the checkout’s Git history.");
  }
}

function gitCommitDiff(checkout: CheckoutTarget, sha: string): string | undefined {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) return undefined;
  try {
    return execFileSync(
      "git",
      ["-C", checkout.cwd, "--no-lazy-fetch", "show", "--no-ext-diff", "--no-color", "--patch", "--format=", sha],
      { encoding: "utf8", timeout: 5000, maxBuffer: 256 * 1024 },
    ).slice(0, 15_000);
  } catch {
    return undefined;
  }
}

function pulsePack(): Pack {
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  return {
    id: "pulse",
    name: "Pulse",
    icon: "health",
    shortcut: "u",
    about: "Declarative chart block showcase (sparkline, columns, stacked).",
    summary: "3 charts · last 7 days",
    entries: [],
    page: {
      blocks: [
        { kind: "metrics", title: "Weekly summary", items: [{ label: "PRs merged", value: "24", tone: "ok" }, { label: "Median cycle", value: "3.4 h" }, { label: "Deploys", value: "11", tone: "accent" }, { label: "Failures", value: "1", tone: "warn" }] },
        { kind: "chart", variant: "sparkline", title: "Latency p95", unit: "ms", labels: days, series: [{ label: "p95", values: [18, 22, 19, 25, 20, 17, 19], tone: "accent" }] },
        { kind: "chart", variant: "columns", title: "Merged PRs per day", labels: days, series: [{ label: "Merged", values: [3, 5, 2, 6, 4, 2, 2], tone: "ok" }] },
        { kind: "chart", variant: "stacked", title: "Check outcomes", labels: days, series: [{ label: "Passed", values: [14, 18, 12, 21, 16, 8, 9], tone: "ok" }, { label: "Retried", values: [2, 1, 2, 1, 0, 1, 0], tone: "warn" }, { label: "Failed", values: [0, 1, 0, 0, 0, 0, 0], tone: "bad" }] },
      ],
    },
  };
}

async function seedTasksIfEmpty(store: ReturnType<typeof createTasksStore>, repo: string, now: number) {
  if ((await store.list("")).tasks.length > 0) return;
  const review = await store.create({ title: "Audit 1C confirmation cards", kind: "task", status: "next", priority: "high", repo, notes: "Check desktop and mobile spacing." }, "");
  await store.upsertRun({ taskId: review.id, status: "handed-off", repo, agent: "claude", pr: `https://github.com/${repo}/pull/671`, startedAt: now - 40 * 60_000, updatedAt: now - 5 * 60_000 });
  await store.create({ title: "Fix header wrapping on narrow phones", kind: "bug", status: "doing", priority: "urgent", repo, due: new Date(now - 86400_000).toISOString().slice(0, 10) }, "");
  await store.create({ title: "Adopt --cx-* tokens for the first pilot", kind: "adr", status: "next", priority: "normal", repo }, "");
  await store.create({ title: "Wait for D1 staging credentials", kind: "task", status: "waiting", priority: "normal", repo, waitingOn: "Cloudflare" }, "");
  await store.create({ title: "Explore keyboard chord for skin toggle", kind: "task", status: "inbox", priority: "low", private: true }, "");
}

export async function localLive(
  serve: boolean,
  engine?: CommandEngine,
  tasksEngine?: TasksEngine,
  opts?: {
    dbWasm?: WebAssembly.Module;
    tableWasm?: WebAssembly.Module;
    parquetWasm?: WebAssembly.Module;
    parquetDir?: string;
    /** Modules of packs from outside core; `DOVRE_CANARY_PACKS` otherwise. */
    packs?: readonly string[];
  },
) {
  const { checkouts, owner } = discoverCheckouts();
  const primaryRepo = checkouts[0].repo;
  const repos = checkouts.map((c) => c.repo);
  const nowMs = Date.now();
  if (serve) mkdirSync("dist/canary", { recursive: true });
  const db = openDb(serve ? { path: "dist/canary/live.sqlite" } : { path: ":memory:" });
  const dbBundle = opts?.dbWasm
    ? createDbPluginBundle({ wasm: opts.dbWasm, db: db.DB, tableWasm: opts.tableWasm })
    : undefined;
  const parquetDir = opts?.parquetDir ?? process.env.DOVRE_PARQUET_DIR?.trim();
  const extraPlugins: Plugin[] = [];
  if (dbBundle) extraPlugins.push(dbBundle.plugin);
  if (opts?.parquetWasm && parquetDir) {
    extraPlugins.push(
      parquetPlugin({ wasm: opts.parquetWasm, source: dirParquetSource(parquetDir), tableWasm: opts.tableWasm }),
    );
  }
  const store = createTasksStore(db.DB, { kv: createMemoryKv() });
  await store.migrate();
  await seedTasksIfEmpty(store, primaryRepo, nowMs);

  const deployOverlay = new Map<number, "approved" | "rejected">();
  const deployLog: Logged[] = [];
  const extraSessions: AgentSessionRecord[] = sampleSessions(primaryRepo, nowMs);
  let sessionSeq = extraSessions.length + 1;
  let logSeq = 1;
  const rexSession = process.env.DOVRE_REX_SESSION?.trim();
  const bridge = rexSession
    ? rexBridge({ codeDir: dirname(checkouts[0].cwd), owners: owner, session: rexSession, client: process.env.DOVRE_REX_CLIENT?.trim() })
    : undefined;
  const token = process.env.GITHUB_TOKEN?.trim();
  const github = token
    ? createGhe({ host: "github.com", token, fetchFn: (url, init) => fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(8000) }) })
    : undefined;

  const kv = createMemoryKv();
  const outside = await loadOutsidePacks(opts?.packs ?? packPaths(process.env.DOVRE_CANARY_PACKS));
  for (const problem of outside.problems) console.error(problem);
  const packs = await createPackRuntime({
    packs: outside.packs,
    runtime: "local",
    env: process.env,
    db: db.DB,
    kv,
    services: {
      ...(github ? { forge: createForgeService({ github, host: "github.com", owners: owner }) } : {}),
      checkouts: { list: async () => checkouts.map((c) => ({ repo: c.repo, label: c.label ?? c.repo })) },
    },
  });

  const host = await createWorkspaceHost({
    packs,
    repos,
    owners: owner,
    checkouts,
    activeRepo: primaryRepo,
    loadGit: async (c) => gitLog(c),
    loadCommitDiff: async (repo, sha) => {
      const target = checkouts.find((c) => c.repo === repo);
      return target ? gitCommitDiff(target, sha) : undefined;
    },
    github,
    loadTasks: async () => store.list(""),
    loadDeploys: () => loadLiveDeploys({ github, repos, overlay: deployOverlay, primaryRepo }),
    loadDeployLog: async () => deployLog,
    approveDeploys: true,
    loadSessions: () => loadLiveSessions({ bridge, primaryRepo, extraSessions }),
    rexAgents: ["codex", "claude", "agy"],
    rexControlEnabled: true,
    extraPacks: () => [pulsePack()],
    apps: createAppsReader(appsFromEnv(process.env)),
    plugins: extraPlugins.length > 0 ? extraPlugins : undefined,
    refreshMs: serve ? 30_000 : 0,
    engine,
    tasksEngine,
    label: checkouts.length > 1 ? `${owner} · ${checkouts.length} repos` : primaryRepo,
  });

  const act: ActionConfig = {
    db: db.DB,
    handle: packs.handler((id) => host.refresh(id), async (input, descriptor, view) => {
      if ((input.op === "db.query" || input.op === "db.filter") && dbBundle) {
        return dbBundle.handleAction(input, descriptor, view);
      }
      if (input.op.startsWith("tasks.")) {
        const res = await executeTaskAction(input, {
          store,
          viewer: "",
          owners: owner,
          launchRex: async (req) => {
            const harness = req.harness as AgentHarness;
            const checkout = checkouts.find((c) => c.repo === req.repo) ?? checkouts[0];
            if (bridge) await bridge.interactive(req.repo, checkout.cwd, { kind: "issue", number: req.task.id, agent: harness });
            extraSessions.unshift({ sessionId: `task-${req.task.id}`, title: req.task.title, intent: "issue", targetRef: `#${req.task.id}`, targetCommand: input.command, harness, repo: req.repo, state: "working", pane: bridge ? `%task-${req.task.id}` : undefined, updatedAt: Date.now() });
            await host.refresh("agents");
            return { ok: true, message: bridge ? `Launched ${harness} in Rex for ${req.repo}.` : `Dry-run (set DOVRE_REX_SESSION for real Rex): queued ${harness} for ${req.repo}.` };
          },
        });
        if (res.ok) await host.refresh("tasks");
        return res;
      }
      if (input.op === "agents.start") {
        const harness = (input.fields.harness || "codex") as AgentHarness;
        const active = host.activeCheckout() ?? checkouts[0];
        if (bridge) await bridge.interactive(active.repo, active.cwd, { kind: "session", agent: harness });
        const id = `sess-${sessionSeq++}`;
        extraSessions.unshift({ sessionId: id, title: `Interactive ${harness} session`, intent: "session", harness, repo: active.repo, state: "working", pane: bridge ? `%${id}` : undefined, updatedAt: Date.now() });
        await host.refresh("agents");
        return { ok: true, message: bridge ? `Started ${harness} session in Rex (${active.repo}).` : `Dry-run (set DOVRE_REX_SESSION for real Rex): started ${harness} session.` };
      }
      if (input.op === "agents.resume") {
        const active = host.activeCheckout() ?? checkouts[0];
        if (bridge) await bridge.interactive(active.repo, active.cwd, { kind: "resume", pane: input.version });
        return { ok: true, message: bridge ? `Focused Rex pane ${input.version}.` : `Dry-run (set DOVRE_REX_SESSION for real Rex): focus pane ${input.version}.` };
      }
      if (input.op.startsWith("deploys.")) {
        const idMatch = /^packs deploys show (\d+)$/.exec(input.command);
        if (!idMatch) return { ok: false, message: "Unknown deploy run." };
        const res = await decideLiveDeploy({ github, db: db.DB, repo: primaryRepo, runId: Number(idMatch[1]), approved: input.op === "deploys.approve", overlay: deployOverlay, deployLog, nextLogId: () => logSeq++ });
        if (res.ok) await host.refresh("deploys");
        return res;
      }
      return { ok: false, message: `Unsupported action ${input.op}.` };
    }),
  };

  if (serve) host.start();
  return { host, act, close: () => host.stop() };
}
