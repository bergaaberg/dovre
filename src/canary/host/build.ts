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
import { projectAgentPack, type AgentSessionRecord, type RexChoice } from "../agents.ts";
import { deploysPack, deploysContributions } from "../deploys.ts";
import { createGitHubProvider, githubContributions, githubPacks, type GitHubSnapshot } from "../github.ts";
import { launchpadPack, type AppStatus } from "../launchpad.ts";
import type { Pack, Workspace } from "../pack.ts";
import { tagFor } from "../notifications.ts";
import { projectHomeViews, type PackContribution } from "../projections.ts";
import { createSnapshotStore, defaultSignature, type SourceStatus, type WorkspaceScope } from "../snapshot.ts";
import { tasksPack, tasksContributions } from "../tasks.ts";
import { commitsPack } from "./commits.ts";
import { addPacks, buildWorkspace, failureLog } from "./isolation.ts";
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
  if (repos.length === 0 && !opts.allowNoRepos) throw new Error("At least one repository is required.");

  const checkouts: CheckoutTarget[] = (opts.checkouts ?? []).map((c) => {
    const repo = normalizeRepo(c.repo, opts.owners);
    return { repo, cwd: c.cwd, ...(c.label ? { label: c.label } : {}) };
  });

  let activeRepo = opts.activeRepo ? normalizeRepo(opts.activeRepo, opts.owners) : (checkouts[0]?.repo ?? repos[0] ?? "");
  const getActiveCheckout = () => checkouts.find((c) => c.repo === activeRepo);

  const github = opts.github
    ? createGitHubProvider({ repos, owners: opts.owners, github: opts.github, viewerLogin: opts.viewerLogin, now })
    : undefined;

  const label = opts.label ?? (repos.length === 1 ? repos[0] : `${repos.length} repositories`);
  const defaultViewer = opts.viewer?.trim().toLowerCase() || undefined;
  const viewerCache = new Map<string, Workspace>();
  const failures = failureLog();

  function build(statuses: Record<string, SourceStatus>, viewerOverride?: string): Workspace {
    const at = now();
    const isDefault = viewerOverride === undefined;
    if (isDefault) viewerCache.clear();
    const activeViewer = (isDefault ? defaultViewer : viewerOverride)?.trim().toLowerCase() || undefined;
    const packs: Pack[] = [];

    const gitLog = typeof statuses.git?.data === "string" ? statuses.git.data : "";
    const active = getActiveCheckout();
    const repo = activeRepo;
    if (repo) {
      packs.push(
        commitsPack(
          gitLog,
          active?.label ?? activeRepo,
          opts.loadCommitDiff ? (sha) => opts.loadCommitDiff!(repo, sha) : undefined,
          Boolean(statuses.git?.error),
        ),
      );
    }

    if (statuses.github?.data) {
      addPacks(packs, "github", () => {
        const ghSnap = statuses.github.data as GitHubSnapshot;
        // Only issues contribute agenda rows. PRs supply attention and activity.
        // Keep the shared stale warning on one pack.
        const [shared] = githubContributions(ghSnap);
        return githubPacks(ghSnap).map((pack) => ({
          ...pack,
          contributions: pack.id === "issues"
            ? { ...shared, attention: [], activity: [] }
            : { ...shared, agenda: [], stale: false },
        }));
      }, failures);
    }

    if (statuses.tasks && statuses.tasks.state !== "offline") {
      const payload = (statuses.tasks.data as TasksPayload | null) ?? { tasks: [], runs: [] };
      addPacks(packs, "tasks", () => [{
        ...tasksPack({
          ...payload,
          viewer: activeViewer ?? "",
          rexEnabled: opts.rexControlEnabled !== false,
          harnesses: opts.rexAgents,
          repos,
          now: at,
          timeZone,
          tasksEngine: opts.tasksEngine,
          app: opts.tasksApp,
        }),
        contributions: tasksContributions({
          ...payload,
          now: at,
          timeZone,
          stale: statuses.tasks.state === "stale",
          error: statuses.tasks.error,
        }),
      }], failures);
    }

    if (statuses.deploys && statuses.deploys.state !== "offline") {
      addPacks(packs, "deploys", () => {
        const payload = (statuses.deploys.data as { deploys: Deploy[]; log: Logged[] } | null) ?? { deploys: [], log: [] };
        const input = {
          deploys: payload.deploys,
          log: payload.log,
          approve: opts.approveDeploys,
          stale: statuses.deploys.state === "stale",
          error: statuses.deploys.error,
          now: at,
        };
        return [{ ...deploysPack(input), contributions: deploysContributions(input) }];
      }, failures);
    }

    if (statuses.agents && statuses.agents.state !== "offline") {
      addPacks(packs, "agents", () => {
        const sessions = (statuses.agents.data as AgentSessionRecord[] | null) ?? [];
        const repo = activeRepo;
        const project = (rex?: RexChoice) => projectAgentPack(sessions, {
          controlEnabled: opts.rexControlEnabled,
          harnesses: opts.rexAgents,
          defaultRepo: repo,
          ...(rex ? { rex } : {}),
        });
        const { rexSession } = opts;
        const { pack, contribution } = project(rexSession?.shown());
        return [{
          ...pack,
          contributions: contribution,
          // A session opened in Rex a moment ago can be chosen at once.
          ...(rexSession ? {
            loadView: async (command, base) => {
              if (command !== "packs agents") return undefined;
              const { page } = project(await rexSession.fresh()).pack;
              return { view: { ...base, blocks: page?.blocks, actions: page?.actions ?? [] } };
            },
          } : {}),
        }];
      }, failures);
    }

    if (opts.apps) {
      addPacks(packs, "launchpad", () => [launchpadPack((statuses.apps?.data as AppStatus[] | null) ?? [], at)], failures);
    }
    if (opts.extraPacks) addPacks(packs, "extra", opts.extraPacks, failures);
    for (const plugin of opts.plugins ?? []) {
      if (plugin.packs) addPacks(packs, plugin.id, () => plugin.packs!({ viewer: activeViewer, now: at }), failures);
    }

    if (opts.packs) {
      addPacks(packs, "outside", () => opts.packs!.show(statuses, { now: at, taken: packs, ...(activeViewer ? { viewer: activeViewer } : {}) }), failures);
    }

    return buildWorkspace(label, packs, (contributions) => {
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
    }, failures);
  }

  const refreshMs = opts.refreshMs ?? 0;
  const store = createSnapshotStore<Workspace>({
    scope: { repos, activeRepo, activeCwd: getActiveCheckout()?.cwd },
    hub: opts.hub,
    shareReads: opts.shareReads,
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
      ...(opts.packs?.sources(refreshMs) ?? []),
    ],
    build: (statuses) => build(statuses),
    // Private tasks and runs, and what an outside pack shows to one person, can change without appearing in the default view.
    // Only the digest stays in the store. The hub sends source topics alone.
    signature: (view, statuses) => defaultSignature({ view, tasks: statuses.tasks?.data, outside: opts.packs?.digest(statuses) }, statuses),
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
