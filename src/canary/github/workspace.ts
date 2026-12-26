/**
 * Standalone GitHub canary workspace with optional revision-aware Rex review handoff (#648).
 * Works completely without Rex; never posts, approves, merges, or switches checkouts.
 */
import type { Ghe } from "../../sources/ghe.ts";
import { workspace, type Workspace } from "../pack.ts";
import { projectHomeViews } from "../projections.ts";
import { createSnapshotStore, type SourceStatus } from "../snapshot.ts";
import { createGitHubProvider, reviewPromptFor } from "./client.ts";
import { githubContributions } from "./contributions.ts";
import { toCanaryPacks } from "./project.ts";
import type { GitHubPull, GitHubSnapshot, VerifyPullResult } from "./types.ts";

export type ReviewedSession = {
  pane: string;
  headSha: string;
  agent?: string;
};

export type ReviewState = {
  kind: "fresh" | "current" | "new_commits";
  reviewedSha?: string;
  currentSha: string;
  pane?: string;
  isFork: boolean;
};

export function reviewStateFor(
  pull: Pick<GitHubPull, "headSha" | "isFork">,
  prior?: ReviewedSession,
): ReviewState {
  const currentSha = pull.headSha.toLowerCase();
  const isFork = pull.isFork === true;
  if (!prior) return { kind: "fresh", currentSha, isFork };
  const reviewedSha = prior.headSha.toLowerCase();
  if (reviewedSha === currentSha) {
    return { kind: "current", reviewedSha, currentSha, pane: prior.pane, isFork };
  }
  return { kind: "new_commits", reviewedSha, currentSha, isFork };
}

function recordId(repo: string, number: number, multiRepo: boolean): string {
  if (!multiRepo) return String(number);
  return `${repo.split("/").pop()!.replace(/[^a-zA-Z0-9-]/g, "-")}-${number}`;
}

export type PrepareReviewResult =
  | {
      ok: true;
      pull: GitHubPull;
      reviewState: ReviewState;
      prompt: string;
      /** True only when returning to an existing session at the exact same head SHA. */
      canResumePane: boolean;
      pane?: string;
    }
  | {
      ok: false;
      reason: Extract<VerifyPullResult, { ok: false }>["reason"];
      currentHeadSha?: string;
      error?: string;
    };

export async function createGitHubWorkspace(opts: {
  repos: readonly string[];
  owners: string;
  github: Pick<Ghe, "rest">;
  viewerLogin?: string;
  timeZone?: string;
  perPage?: number;
  refreshMs?: number;
  label?: string;
  rexAgents?: readonly string[];
  reviewedSessions?: () => ReadonlyMap<string, ReviewedSession>;
  now?: () => number;
}) {
  const now = opts.now ?? Date.now;
  const timeZone = opts.timeZone ?? "UTC";
  const provider = createGitHubProvider({
    repos: opts.repos,
    owners: opts.owners,
    github: opts.github,
    viewerLogin: opts.viewerLogin,
    perPage: opts.perPage,
    now,
  });
  const rexAgents = opts.rexAgents ? [...opts.rexAgents] : [];
  const label = opts.label ?? (provider.repos.length === 1 ? provider.repos[0] : `${provider.repos.length} repositories`);

  function emptySnapshot(): GitHubSnapshot {
    return { at: now(), viewerLogin: opts.viewerLogin ?? null, repos: [] };
  }

  function build(statuses: Record<string, SourceStatus>): Workspace {
    const snap = (statuses.github?.data as GitHubSnapshot | null) ?? emptySnapshot();
    const multiRepo = snap.repos.length > 1;
    const packs = toCanaryPacks(snap);
    const sessions = opts.reviewedSessions?.() ?? new Map<string, ReviewedSession>();
    const contributions = githubContributions(snap);

    const views = workspace(label, packs, () => {
      const home = projectHomeViews(contributions, { now: now(), timeZone });
      return [home.now, home.today, home.needs];
    });

    // Enrich PR detail views with revision-aware review state, fork notice, and optional Rex handoff.
    for (const repoResult of snap.repos) {
      for (const pull of repoResult.pulls) {
        const id = recordId(pull.repo, pull.number, multiRepo);
        const cmd = `packs prs show ${id}`;
        const view = views.get(cmd);
        if (!view) continue;
        const key = `${pull.repo}#${pull.number}`;
        const state = reviewStateFor(pull, sessions.get(key));
        const reviewField =
          state.kind === "current"
            ? { label: "Review state", value: "Reviewed at current SHA", tone: "ok" as const }
            : state.kind === "new_commits"
              ? { label: "Review state", value: `New commits since ${state.reviewedSha?.slice(0, 7)}`, tone: "warn" as const }
              : { label: "Review state", value: "Fresh review", tone: "accent" as const };
        const extraFields = [
          reviewField,
          ...(state.isFork ? [{ label: "Source", value: "Fork PR (read-only)", tone: "warn" as const }] : []),
        ];
        if (view.blocks?.[0]?.kind === "properties") {
          view.blocks = [
            { ...view.blocks[0], fields: [...view.blocks[0].fields, ...extraFields] },
            ...view.blocks.slice(1),
          ];
        }
        if (rexAgents.length > 0) {
          view.rex = {
            kind: state.kind === "current" && state.pane ? "resume" : "review",
            repo: pull.repo,
            version: pull.headSha,
            agents: rexAgents,
          };
        }
      }
    }

    return views;
  }

  const store = createSnapshotStore<Workspace>({
    scope: { repos: [...provider.repos], activeRepo: provider.repos[0] ?? "" },
    now,
    sources: [{
      id: "github",
      label: "GitHub",
      intervalMs: opts.refreshMs ?? 0,
      load: () => provider.readAll(),
      isEmpty: (data) => (data as GitHubSnapshot).repos.every((r) => r.issues.length === 0 && r.pulls.length === 0),
    }],
    build,
  });

  await store.refresh();

  async function verifyAndPrepareReview(
    repo: string,
    number: number,
    expectedHeadSha: string,
  ): Promise<PrepareReviewResult> {
    const verified = await provider.verifyPull(repo, number, expectedHeadSha);
    if (!verified.ok) return verified;
    const prior = opts.reviewedSessions?.().get(`${verified.pull.repo}#${verified.pull.number}`);
    const state = reviewStateFor(verified.pull, prior);
    return {
      ok: true,
      pull: verified.pull,
      reviewState: state,
      prompt: reviewPromptFor(verified.pull),
      canResumePane: state.kind === "current" && Boolean(state.pane),
      ...(state.kind === "current" && state.pane ? { pane: state.pane } : {}),
    };
  }

  return {
    current: () => store.current(),
    refresh: () => store.refresh("github"),
    statuses: () => store.statuses(),
    start: () => store.start(),
    stop: () => store.stop(),
    hub: store.hub,
    snapshot: () => (store.statuses().github?.data as GitHubSnapshot | null) ?? emptySnapshot(),
    verifyAndPrepareReview,
    verifyIssue: (repo: string, number: number) => provider.verifyIssue(repo, number),
  };
}
