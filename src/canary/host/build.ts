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
import { deploysCanaryPack, deploysContributions } from "../deploys.ts";
import { createGitHubProvider, githubContributions, toCanaryPacks, type GitHubSnapshot } from "../github.ts";
import { workspace, type CanaryPack, type Entry, type Workspace } from "../pack.ts";
import { projectHomeViews, type PackContribution } from "../projections.ts";
import { createSnapshotStore, type SourceStatus, type WorkspaceScope } from "../snapshot.ts";
import type { CanaryHost, CanaryHostOptions, CheckoutTarget } from "./types.ts";

const REPO_RE = /^[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+$/i;

function normalizeRepo(repo: string, owners: string): string {
  const clean = repo.trim().toLowerCase();
  if (!REPO_RE.test(clean) || !owns(owners, clean.split("/")[0])) {
    throw new Error(`Repository outside REPO_OWNERS: ${repo}`);
  }
  return clean;
}

function commitsPack(log: string, repoLabel: string, at: number): CanaryPack {
  const fields = log ? log.split("\0") : [""];
  const entries: Entry[] = [];
  if (fields.pop() === "" && fields.length % 3 === 0) {
    for (let i = 0; i < fields.length; i += 3) {
      const hash = fields[i];
      const date = new Date(Number(fields[i + 1]) * 1000);
      if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash) || !Number.isFinite(date.getTime())) continue;
      const day = date.toISOString().slice(0, 10);
      const title = fields[i + 2].replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "").trim();
      entries.push({
        id: hash.slice(0, 12),
        group: day,
        title: title.slice(0, 240) || "Untitled commit",
        note: `${repoLabel} · ${hash.slice(0, 12)}`,
        detail: hash,
        detailNote: i === 0 ? "HEAD" : "Commit SHA",
      });
    }
  }
  return {
    id: "commits",
    name: "Commits",
    icon: "branch",
    layout: "timeline",
    shortcut: "c",
    about: `Recent commits for active checkout ${repoLabel}.`,
    summary: entries.length ? `${entries.length} commit${entries.length === 1 ? "" : "s"} · ${repoLabel}` : `No commits · ${repoLabel}`,
    entries,
  };
}

export async function createCanaryHost(opts: CanaryHostOptions): Promise<CanaryHost> {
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

  function build(statuses: Record<string, SourceStatus>): Workspace {
    const at = now();
    const packs: CanaryPack[] = [];
    const contributions: PackContribution[] = [];

    const gitLog = typeof statuses.git?.data === "string" ? statuses.git.data : "";
    const active = getActiveCheckout();
    packs.push(commitsPack(gitLog, active?.label ?? activeRepo, at));

    if (statuses.github?.data) {
      const ghSnap = statuses.github.data as GitHubSnapshot;
      packs.push(...toCanaryPacks(ghSnap));
      contributions.push(...githubContributions(ghSnap));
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
      packs.push(deploysCanaryPack(deployInput));
      contributions.push(deploysContributions(deployInput));
    }

    if (statuses.agents && statuses.agents.state !== "offline") {
      const sessions = (statuses.agents.data as AgentSessionRecord[] | null) ?? [];
      const { pack, contribution } = projectAgentPack(sessions, {
        controlEnabled: opts.rexControlEnabled,
      });
      packs.push(pack);
      contributions.push(contribution);
    }

    return workspace(label, packs, () => {
      const home = projectHomeViews(contributions, { now: at, timeZone });
      return [home.now, home.today, home.needs];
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
        label: "Local Git",
        enabled: Boolean(opts.loadGit && getActiveCheckout()),
        intervalMs: opts.loadGit ? refreshMs : 0,
        load: async () => {
          const checkout = getActiveCheckout();
          return checkout && opts.loadGit ? opts.loadGit(checkout) : "";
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
        id: "agents",
        label: "Agents",
        enabled: Boolean(opts.loadSessions),
        intervalMs: opts.loadSessions ? refreshMs : 0,
        load: () => opts.loadSessions!(),
        isEmpty: (data) => (data as AgentSessionRecord[]).length === 0,
      },
    ],
    build,
  });

  await store.refresh();

  async function selectCheckout(repo: string): Promise<boolean> {
    const clean = repo.trim().toLowerCase();
    const target = checkouts.find((c) => c.repo === clean);
    if (!target) return false;
    activeRepo = target.repo;
    await store.refresh("git");
    return true;
  }

  return {
    scope: (): WorkspaceScope => ({ repos: [...repos], activeRepo, activeCwd: getActiveCheckout()?.cwd }),
    checkouts: () => [...checkouts],
    activeCheckout: getActiveCheckout,
    selectCheckout,
    current: () => store.current(),
    statuses: () => store.statuses(),
    refresh: (id?: string) => store.refresh(id),
    start: () => store.start(),
    stop: () => store.stop(),
    hub: store.hub,
  };
}
