/**
 * Unified local canary host (#664).
 *
 * Composes `#640` snapshot refreshes, `#648` GitHub reads, `#649` agent lifecycle,
 * the `#662` deploys pilot, and `#645` Now/Today projections behind one 2C
 * multi-repo portfolio + selectable active checkout.
 */
import type { Logged } from "../../actions/deploys.ts";
import { owns } from "../../owners.ts";
import type { Deploy } from "../../sources/ghe.ts";
import { projectAgentPack, type AgentSessionRecord } from "../agents.ts";
import { deploysPack, deploysContributions } from "../deploys.ts";
import { createGitHubProvider, githubContributions, githubPacks, type GitHubSnapshot } from "../github.ts";
import { launchpadPack, type AppStatus } from "../launchpad.ts";
import { workspace, type Pack, type Workspace } from "../pack.ts";
import { tagFor } from "../notifications.ts";
import { composePlugins } from "../plugin.ts";
import { projectHomeViews, type PackContribution } from "../projections.ts";
import { createSnapshotStore, defaultSignature, type SourceStatus, type WorkspaceScope } from "../snapshot.ts";
import { tasksPack, tasksContributions } from "../tasks.ts";
import { commitsPack } from "./commits.ts";
import { statusView } from "./status.ts";
import type { WorkspaceHost, WorkspaceHostOptions, CheckoutTarget, TasksPayload } from "./types.ts";

const REPO_RE = /^[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+$/i;

function normalizeRepo(repo: string, owners: string): string {
  const clean = repo.trim().toLowerCase();
  if (!REPO_RE.test(clean) || !owns(owners, clean.split("/")[0])) {
    throw new Error(`Repository outside REPO_OWNERS: ${repo}`);
  }
  return clean;
}

function unmuted(contributions: readonly PackContribution[], muted?: ReadonlySet<string>): readonly PackContribution[] {
  if (!muted?.size) return contributions;
  return contributions.map((c) => (c.attention ? { ...c, attention: c.attention.filter((item) => !muted.has(tagFor(c.packId, item))) } : c));
}

export async function createWorkspaceHost(opts: WorkspaceHostOptions): Promise<WorkspaceHost> {
  const now = opts.now ?? Date.now;
  const timeZone = opts.timeZone ?? "UTC";
  const repos = [...new Set(opts.repos.map((r) => normalizeRepo(r, opts.owners)))];
  if (repos.length === 0) throw new Error("At least one repository is required.");

  const checkouts: CheckoutTarget[] = (opts.checkouts ?? []).map((c) => {
    const repo = normalizeRepo(c.repo, opts.owners);
    return { repo, cwd: c.cwd, ...(c.label ? { label: c.label } : {}) };
  });

  let activeRepo = opts.activeRepo ? normalizeRepo(opts.activeRepo, opts.owners) : (checkouts[0]?.repo ?? repos[0]);
  const getActiveCheckout = () => checkouts.find((c) => c.repo === activeRepo);

  const github = opts.github
    ? createGitHubProvider({ repos, owners: opts.owners, github: opts.github, viewerLogin: opts.viewerLogin, now })
    : undefined;

  const label = opts.label ?? (repos.length === 1 ? repos[0] : `${repos.length} repositories`);
  const defaultViewer = opts.viewer?.trim().toLowerCase() || undefined;
  const viewerCache = new Map<string, Workspace>();

  function build(statuses: Record<string, SourceStatus>, viewerOverride?: string): Workspace {
    const at = now();
    const isDefault = viewerOverride === undefined;
    if (isDefault) viewerCache.clear();
    const activeViewer = (isDefault ? defaultViewer : viewerOverride)?.trim().toLowerCase() || undefined;
    const packs: Pack[] = [];
    const contributions: PackContribution[] = [];

    const gitLog = typeof statuses.git?.data === "string" ? statuses.git.data : "";
    const active = getActiveCheckout();
    const repo = activeRepo;
    packs.push(
      commitsPack(
        gitLog,
        active?.label ?? activeRepo,
        opts.loadCommitDiff ? (sha) => opts.loadCommitDiff!(repo, sha) : undefined,
      ),
    );

    if (statuses.github?.data) {
      const ghSnap = statuses.github.data as GitHubSnapshot;
      packs.push(...githubPacks(ghSnap));
      contributions.push(...githubContributions(ghSnap));
    }

    if (statuses.tasks && statuses.tasks.state !== "offline") {
      const payload = (statuses.tasks.data as TasksPayload | null) ?? { tasks: [], runs: [] };
      packs.push(
        tasksPack({
          ...payload,
          viewer: activeViewer ?? "",
          rexEnabled: opts.rexControlEnabled !== false,
          harnesses: opts.rexAgents,
          now: at,
          tasksEngine: opts.tasksEngine,
        }),
      );
      contributions.push(
        tasksContributions({
          ...payload,
          now: at,
          stale: statuses.tasks.state === "stale",
          error: statuses.tasks.error,
        }),
      );
    }

    if (statuses.deploys && statuses.deploys.state !== "offline") {
      const payload = (statuses.deploys.data as { deploys: Deploy[]; log: Logged[] } | null) ?? { deploys: [], log: [] };
      const deployInput = {
        deploys: payload.deploys,
        log: payload.log,
        approve: opts.approveDeploys,
        stale: statuses.deploys.state === "stale",
        error: statuses.deploys.error,
        now: at,
      };
      packs.push(deploysPack(deployInput));
      contributions.push(deploysContributions(deployInput));
    }

    if (statuses.agents && statuses.agents.state !== "offline") {
      const sessions = (statuses.agents.data as AgentSessionRecord[] | null) ?? [];
      const { pack, contribution } = projectAgentPack(sessions, {
        controlEnabled: opts.rexControlEnabled,
        harnesses: opts.rexAgents,
        defaultRepo: activeRepo,
      });
      packs.push(pack);
      contributions.push(contribution);
    }

    if (opts.apps) {
      const pack = launchpadPack((statuses.apps?.data as AppStatus[] | null) ?? [], at);
      packs.push(pack);
      contributions.push(pack.contributions!);
    }

    if (opts.extraPacks) {
      for (const p of opts.extraPacks()) {
        packs.push(p);
        if (p.contributions) contributions.push(p.contributions);
      }
    }

    if (opts.plugins?.length) {
      for (const p of composePlugins(opts.plugins).packsFor({ viewer: activeViewer, now: at })) {
        packs.push(p);
        if (p.contributions) contributions.push(p.contributions);
      }
    }

    return workspace(label, packs, () => {
      const home = projectHomeViews(unmuted(contributions, opts.muted?.()), {
        now: at,
        timeZone,
        ...(activeViewer ? { viewer: activeViewer } : {}),
        ...(opts.engine ? { engine: opts.engine } : {}),
      });
      return [
        home.now,
        home.today,
        home.needs,
        statusView(statuses, { now: at, refreshEnabled: opts.refreshActionEnabled }),
      ];
    });
  }

  const refreshMs = opts.refreshMs ?? 0;
  const store = createSnapshotStore<Workspace>({
    scope: { repos, activeRepo, activeCwd: getActiveCheckout()?.cwd },
    hub: opts.hub,
    now,
    sources: [
      {
        id: "git",
        label: opts.loadGit && getActiveCheckout() ? "Local Git" : "Commits",
        enabled: Boolean((opts.loadGit && getActiveCheckout()) || opts.loadCommits),
        intervalMs: opts.loadGit || opts.loadCommits ? refreshMs : 0,
        load: async () => {
          const checkout = getActiveCheckout();
          if (checkout && opts.loadGit) return opts.loadGit(checkout);
          if (opts.loadCommits) return opts.loadCommits(activeRepo);
          return "";
        },
        isEmpty: (data) => (data as string).length === 0,
      },
      {
        id: "github",
        label: "GitHub",
        enabled: Boolean(github),
        intervalMs: github ? refreshMs : 0,
        load: () => github!.readAll(),
        isEmpty: (data) => (data as GitHubSnapshot).repos.every((r) => r.issues.length === 0 && r.pulls.length === 0),
      },
      {
        id: "deploys",
        label: "Deploys",
        enabled: Boolean(opts.loadDeploys),
        intervalMs: opts.loadDeploys ? refreshMs : 0,
        load: async () => {
          const [deploys, log] = await Promise.all([
            opts.loadDeploys!(repos),
            opts.loadDeployLog ? opts.loadDeployLog() : Promise.resolve([]),
          ]);
          return { deploys, log };
        },
        isEmpty: (data) => (data as { deploys: Deploy[] }).deploys.length === 0,
      },
      {
        id: "tasks",
        label: "Tasks",
        enabled: Boolean(opts.loadTasks),
        intervalMs: opts.loadTasks ? refreshMs : 0,
        load: () => opts.loadTasks!(),
        isEmpty: (data) => (data as TasksPayload).tasks.length === 0,
      },
      {
        id: "agents",
        label: "Agents",
        enabled: Boolean(opts.loadSessions),
        intervalMs: opts.loadSessions ? refreshMs : 0,
        load: () => opts.loadSessions!(),
        isEmpty: (data) => (data as AgentSessionRecord[]).length === 0,
      },
      ...(opts.apps
        ? [{
            id: "apps",
            label: "Launchpad",
            intervalMs: refreshMs,
            load: () => opts.apps!.read(),
            isEmpty: (data: unknown) => (data as AppStatus[]).length === 0,
          }]
        : []),
    ],
    build: (statuses) => build(statuses),
    // Private tasks and runs can change without appearing in the default view.
    // Only the digest stays in the store. The hub sends source topics alone.
    signature: (view, statuses) => defaultSignature({ view, tasks: statuses.tasks?.data }, statuses),
  });

  await store.refresh();

  async function selectCheckout(repo: string): Promise<boolean> {
    const clean = repo.trim().toLowerCase();
    const target = checkouts.find((c) => c.repo === clean);
    if (!target) return false;
    if (activeRepo !== target.repo) {
      activeRepo = target.repo;
      store.invalidate("git");
    }
    await store.refresh("git");
    return true;
  }

  function forViewer(viewer?: string): Workspace {
    const clean = viewer?.trim().toLowerCase() || undefined;
    if (clean === defaultViewer) return store.current();
    const key = clean ?? "";
    const cached = viewerCache.get(key);
    if (cached) return cached;
    const built = build(store.statuses(), key);
    viewerCache.set(key, built);
    return built;
  }

  return {
    scope: (): WorkspaceScope => ({ repos: [...repos], activeRepo, activeCwd: getActiveCheckout()?.cwd }),
    checkouts: () => [...checkouts],
    activeCheckout: getActiveCheckout,
    selectCheckout,
    current: () => store.current(),
    forViewer,
    statuses: () => store.statuses(),
    refresh: (id?: string) => store.refresh(id),
    start: () => store.start(),
    stop: () => store.stop(),
    hub: store.hub,
  };
}
