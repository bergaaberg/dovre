/**
 * Unified Node-only live test harness for the Dovre 2.0 canary (#672).
 *
 * Connects `createCanaryHost()` with real local Git checkouts, a SQLite-backed
 * `tasks` store, sample waiting deploys (dry-run overlay), optional real GitHub
 * reads (when `GITHUB_TOKEN` is set), sample agent sessions, a `pulse` chart
 * showcase pack, and confirmed `POST /act` handling.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Logged } from "../src/actions/deploys.ts";
import { rexBridge } from "../src/bridge/rex.ts";
import type { CanaryActionConfig } from "../src/canary/actions.ts";
import type { AgentHarness, AgentSessionRecord } from "../src/canary/agents.ts";
import { createCanaryHost, type CheckoutTarget } from "../src/canary/host.ts";
import type { CanaryPack } from "../src/canary/pack.ts";
import { createMemoryKv } from "../src/canary/persistence.ts";
import { createTasksStore, executeTaskAction } from "../src/canary/tasks.ts";
import { openDb } from "../src/db.ts";
import { createGhe, type Deploy } from "../src/sources/ghe.ts";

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
  const parent = dirname(cwd);
  try {
    for (const entry of readdirSync(parent, { withFileTypes: true })) {
      if (checkouts.length >= 5) break;
      if (!entry.isDirectory()) continue;
      const full = join(parent, entry.name);
      if (full === cwd || !existsSync(join(full, ".git"))) continue;
      const repo = repoFromDir(full);
      if (!repo || repo.split("/")[0] !== owner) continue;
      if (checkouts.some((c) => c.repo === repo)) continue;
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
    return "";
  }
}

function pulsePack(): CanaryPack {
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
        {
          kind: "metrics",
          title: "Weekly summary",
          items: [
            { label: "PRs merged", value: "24", tone: "ok" },
            { label: "Median cycle", value: "3.4 h" },
            { label: "Deploys", value: "11", tone: "accent" },
            { label: "Failures", value: "1", tone: "warn" },
          ],
        },
        {
          kind: "chart",
          variant: "sparkline",
          title: "Latency p95",
          unit: "ms",
          labels: days,
          series: [{ label: "p95", values: [18, 22, 19, 25, 20, 17, 19], tone: "accent" }],
        },
        {
          kind: "chart",
          variant: "columns",
          title: "Merged PRs per day",
          labels: days,
          series: [{ label: "Merged", values: [3, 5, 2, 6, 4, 2, 2], tone: "ok" }],
        },
        {
          kind: "chart",
          variant: "stacked",
          title: "Check outcomes",
          labels: days,
          series: [
            { label: "Passed", values: [14, 18, 12, 21, 16, 8, 9], tone: "ok" },
            { label: "Retried", values: [2, 1, 2, 1, 0, 1, 0], tone: "warn" },
            { label: "Failed", values: [0, 1, 0, 0, 0, 0, 0], tone: "bad" },
          ],
        },
      ],
    },
  };
}

function sampleDeploys(repo: string, now: number): Deploy[] {
  const sha = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
  return [
    {
      id: 9001,
      name: "Deploy production",
      title: "Release canary-2.0.0-rc1",
      actor: "andreas",
      createdAt: new Date(now - 25 * 60_000).toISOString(),
      url: `https://github.com/${repo}/actions/runs/9001`,
      sha: sha.slice(0, 7),
      headSha: sha,
      branch: "dovre-2.0",
      repo,
      envs: [{ id: 1, name: "production" }],
      superseded: [{
        id: 8999,
        name: "Deploy production",
        sha: "0f1e2d3",
        headSha: "0f1e2d3456789012345678901234567890abcdef",
        branch: "dovre-2.0",
        actor: "andreas",
        title: "Previous RC",
        createdAt: new Date(now - 3 * 3600_000).toISOString(),
        url: `https://github.com/${repo}/actions/runs/8999`,
      }],
      more: false,
    },
  ];
}

function sampleSessions(repo: string, now: number): AgentSessionRecord[] {
  return [
    {
      sessionId: "sess-1",
      title: "Review canary chart renderer",
      intent: "review",
      targetRef: "#670",
      harness: "claude",
      repo,
      state: "needs_input",
      pane: "%1",
      updatedAt: now - 4 * 60_000,
    },
    {
      sessionId: "sess-2",
      title: "Verify Tasks viewer isolation",
      intent: "issue",
      targetRef: "#666",
      harness: "codex",
      repo,
      state: "working",
      pane: "%2",
      updatedAt: now - 2 * 60_000,
    },
  ];
}

async function seedTasksIfEmpty(store: ReturnType<typeof createTasksStore>, repo: string, now: number) {
  const existing = await store.list("");
  if (existing.tasks.length > 0) return;
  const review = await store.create({ title: "Audit 1C confirmation cards", kind: "task", status: "next", priority: "high", repo, notes: "Check desktop and mobile spacing." }, "");
  await store.upsertRun({ taskId: review.id, status: "handed-off", repo, agent: "claude", pr: `https://github.com/${repo}/pull/671`, startedAt: now - 40 * 60_000, updatedAt: now - 5 * 60_000 });
  await store.create({ title: "Fix header wrapping on narrow phones", kind: "bug", status: "doing", priority: "urgent", repo, due: new Date(now - 86400_000).toISOString().slice(0, 10) }, "");
  await store.create({ title: "Adopt --cx-* tokens for Skribb pilot", kind: "adr", status: "next", priority: "normal", repo }, "");
  await store.create({ title: "Wait for D1 staging credentials", kind: "task", status: "waiting", priority: "normal", repo, waitingOn: "Cloudflare" }, "");
  await store.create({ title: "Explore keyboard chord for skin toggle", kind: "task", status: "inbox", priority: "low", private: true }, "");
}

export async function localLive(serve: boolean) {
  const { checkouts, owner } = discoverCheckouts();
  const primaryRepo = checkouts[0].repo;
  const repos = checkouts.map((c) => c.repo);
  const nowMs = Date.now();
  if (serve) mkdirSync("dist/canary", { recursive: true });
  const db = openDb(serve ? { path: "dist/canary/live.sqlite" } : { path: ":memory:" });
  const store = createTasksStore(db.DB, { kv: createMemoryKv() });
  await store.migrate();
  await seedTasksIfEmpty(store, primaryRepo, nowMs);

  const deployOverlay = new Map<number, "approved" | "rejected">();
  const deployLog: Logged[] = [];
  const liveSessions: AgentSessionRecord[] = sampleSessions(primaryRepo, nowMs);
  let sessionSeq = liveSessions.length + 1;
  let logSeq = 1;
  const rexSession = process.env.DOVRE_REX_SESSION?.trim();
  const bridge = rexSession
    ? rexBridge({ codeDir: dirname(checkouts[0].cwd), owners: owner, session: rexSession, client: process.env.DOVRE_REX_CLIENT?.trim() })
    : undefined;
  const token = process.env.GITHUB_TOKEN?.trim();
  const github = token
    ? createGhe({ host: "github.com", token, fetchFn: (url, init) => fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(8000) }) })
    : undefined;

  const host = await createCanaryHost({
    repos,
    owners: owner,
    checkouts,
    activeRepo: primaryRepo,
    loadGit: async (c) => gitLog(c),
    github,
    loadTasks: async () => store.list(""),
    loadDeploys: async () => sampleDeploys(primaryRepo, Date.now()).filter((d) => !deployOverlay.has(d.id)),
    loadDeployLog: async () => deployLog,
    approveDeploys: true,
    loadSessions: async () => [...liveSessions],
    rexAgents: ["codex", "claude", "agy"],
    rexControlEnabled: true,
    extraPacks: () => [pulsePack()],
    refreshMs: serve ? 30_000 : 0,
    label: checkouts.length > 1 ? `${owner} · ${checkouts.length} repos` : primaryRepo,
  });

  const act: CanaryActionConfig = {
    db: db.DB,
    handle: async (input) => {
      if (input.op.startsWith("tasks.")) {
        const res = await executeTaskAction(input, {
          store,
          viewer: "",
          owners: owner,
          launchRex: async (req) => {
            const harness = req.harness as AgentHarness;
            const checkout = checkouts.find((c) => c.repo === req.repo) ?? checkouts[0];
            if (bridge) {
              await bridge.interactive(req.repo, checkout.cwd, { kind: "issue", number: req.task.id, agent: harness });
            }
            liveSessions.unshift({
              sessionId: `task-${req.task.id}`,
              title: req.task.title,
              intent: "issue",
              targetRef: `#${req.task.id}`,
              targetCommand: input.command,
              harness,
              repo: req.repo,
              state: "working",
              pane: bridge ? `%task-${req.task.id}` : undefined,
              updatedAt: Date.now(),
            });
            await host.refresh("agents");
            return {
              ok: true,
              message: bridge
                ? `Launched ${harness} in Rex for ${req.repo}.`
                : `Dry-run (set DOVRE_REX_SESSION for real Rex): queued ${harness} for ${req.repo}.`,
            };
          },
        });
        if (res.ok) await host.refresh("tasks");
        return res;
      }
      if (input.op === "agents.start") {
        const harness = (input.fields.harness || "codex") as AgentHarness;
        const active = host.activeCheckout() ?? checkouts[0];
        if (bridge) {
          await bridge.interactive(active.repo, active.cwd, { kind: "session", agent: harness });
        }
        const id = `sess-${sessionSeq++}`;
        liveSessions.unshift({
          sessionId: id,
          title: `Interactive ${harness} session`,
          intent: "session",
          harness,
          repo: active.repo,
          state: "working",
          pane: bridge ? `%${id}` : undefined,
          updatedAt: Date.now(),
        });
        await host.refresh("agents");
        return {
          ok: true,
          message: bridge
            ? `Started ${harness} session in Rex (${active.repo}).`
            : `Dry-run (set DOVRE_REX_SESSION for real Rex): started ${harness} session.`,
        };
      }
      if (input.op === "agents.resume") {
        const active = host.activeCheckout() ?? checkouts[0];
        if (bridge) {
          await bridge.interactive(active.repo, active.cwd, { kind: "resume", pane: input.version });
        }
        return {
          ok: true,
          message: bridge
            ? `Focused Rex pane ${input.version}.`
            : `Dry-run (set DOVRE_REX_SESSION for real Rex): focus pane ${input.version}.`,
        };
      }
      if (input.op.startsWith("deploys.")) {
        const idMatch = /^packs deploys show (\d+)$/.exec(input.command);
        if (!idMatch) return { ok: false, message: "Unknown deploy run." };
        const id = Number(idMatch[1]);
        const approved = input.op === "deploys.approve";
        deployOverlay.set(id, approved ? "approved" : "rejected");
        deployLog.unshift({ id: logSeq++, at: new Date().toISOString(), kind: approved ? "deploy.approve" : "deploy.reject", target: `${primaryRepo}#${id}`, ok: 1, detail: "Dry-run in live canary", error: null });
        await host.refresh("deploys");
        return { ok: true, message: `Dry-run: ${approved ? "approved" : "rejected"} run #${id}.` };
      }
      return { ok: false, message: `Unsupported action ${input.op}.` };
    },
  };

  if (serve) host.start();
  return { host, act, close: () => host.stop() };
}
