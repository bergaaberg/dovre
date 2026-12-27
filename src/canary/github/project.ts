import type { Tone } from "../blocks.ts";
import type { CanaryPack, Entry, View } from "../pack.ts";
import type { CheckRollup, GitHubSnapshot } from "./types.ts";
import {
  GITHUB_ISSUES_OPS,
  GITHUB_PRS_OPS,
  buildIssuesBlocks,
  buildPrsBlocks,
  githubRecordId,
  repoSlug,
  type PrTab,
} from "./views.ts";

const CHECK_TONE: Record<CheckRollup, Tone> = {
  passing: "ok",
  failing: "bad",
  pending: "warn",
  none: "neutral",
};

/** Project a GitHubSnapshot into composable `issues` and `prs` CanaryPacks (`#639`, `#706`). */
export function toCanaryPacks(snapshot: GitHubSnapshot): CanaryPack[] {
  const multiRepo = snapshot.repos.length > 1;
  const repoNames = snapshot.repos.map((r) => r.repo);
  const issues = snapshot.repos.flatMap((r) => r.issues);
  const pulls = snapshot.repos.flatMap((r) => r.pulls);
  const failedRepos = snapshot.repos.filter((r) => r.state !== "ok" && r.state !== "empty");

  const issueEntries: Entry[] = issues.map((issue) => {
    const id = githubRecordId(issue.repo, issue.number, multiRepo);
    return {
      id,
      title: issue.title,
      note: `${issue.repo} #${issue.number}`,
      group: multiRepo ? issue.repo : "Open",
      detail: `Opened by ${issue.author}`,
      detailNote: "Issue",
      properties: [
        { label: "Repository", value: issue.repo, mono: true },
        { label: "Number", value: `#${issue.number}`, mono: true },
        { label: "Author", value: issue.author },
        ...(issue.labels.length > 0 ? [{ label: "Labels", value: issue.labels.join(", ") }] : []),
      ],
      ...(issue.body
        ? {
            blocks: [
              { kind: "surface" as const, id: `issue-${id}-body`, mount: "markdown" as const, title: "Description", fallback: issue.body },
            ],
          }
        : {}),
    };
  });

  const pullEntries: Entry[] = pulls.map((pull) => {
    const id = githubRecordId(pull.repo, pull.number, multiRepo);
    return {
      id,
      title: pull.title,
      note: `${pull.repo} #${pull.number} · ${pull.checks}`,
      group: pull.reviewRequested ? "Review requested" : multiRepo ? pull.repo : "Open",
      detail: `Head ${pull.headSha.slice(0, 12)} · ${pull.branch} -> ${pull.baseBranch}`,
      detailNote: pull.draft ? "Draft" : "Review",
      properties: [
        { label: "Repository", value: pull.repo, mono: true },
        { label: "Number", value: `#${pull.number}`, mono: true },
        { label: "Author", value: pull.author },
        { label: "Branch", value: `${pull.branch} -> ${pull.baseBranch}`, mono: true },
        { label: "Head SHA", value: pull.headSha.slice(0, 12), mono: true },
        { label: "Checks", value: pull.checks, tone: CHECK_TONE[pull.checks] },
        ...(pull.reviewRequested ? [{ label: "Review", value: "Requested", tone: "accent" as const }] : []),
        ...(pull.filesChanged !== undefined
          ? [{ label: "Changes", value: `+${pull.additions ?? 0} / -${pull.deletions ?? 0} · ${pull.filesChanged} ${pull.filesChanged === 1 ? "file" : "files"}`, mono: true }]
          : []),
      ],
      ...((pull.body || pull.diff)
        ? {
            blocks: [
              ...(pull.body
                ? [{ kind: "surface" as const, id: `pr-${id}-body`, mount: "markdown" as const, title: "Description", fallback: pull.body }]
                : []),
              ...(pull.diff
                ? [{ kind: "surface" as const, id: `pr-${id}-diff`, mount: "diff" as const, title: "Changed files", fallback: pull.diff }]
                : []),
            ],
          }
        : {}),
    };
  });

  const failingCount = pulls.filter((p) => p.checks === "failing").length;
  const reviewCount = pulls.filter((p) => p.reviewRequested).length;

  const issuesSummary =
    failedRepos.length === snapshot.repos.length && issues.length === 0
      ? "GitHub unavailable"
      : `${issues.length} open${failedRepos.length ? ` · ${failedRepos.length} repo failed` : ""}`;
  const prsSummary =
    failedRepos.length === snapshot.repos.length && pulls.length === 0
      ? "GitHub unavailable"
      : `${pulls.length} open${failingCount ? ` · ${failingCount} failing` : ""}`;

  const issuesPack: CanaryPack = {
    id: "issues",
    name: "Issues",
    icon: "tasks",
    shortcut: "i",
    about: `Open issues across ${snapshot.repos.length} configured ${snapshot.repos.length === 1 ? "repository" : "repositories"}.`,
    summary: issuesSummary,
    badge: { text: String(issues.length), tone: issues.length > 0 ? "neutral" : "ok" },
    entries: issueEntries,
    operations: GITHUB_ISSUES_OPS,
    page: { blocks: buildIssuesBlocks(issues, repoNames, "all") },
    resolveView(command: string, base: View): View | undefined {
      const m = /^packs issues tab ([a-z0-9-]+)$/.exec(command);
      if (!m) return undefined;
      const slug = m[1]!;
      const valid = new Set(repoNames.map(repoSlug));
      if (!valid.has(slug)) return undefined;
      return {
        ...base,
        command,
        title: `Issues · ${slug}`,
        blocks: buildIssuesBlocks(issues, repoNames, slug),
      };
    },
  };

  const prsPack: CanaryPack = {
    id: "prs",
    name: "Pull requests",
    icon: "pr",
    shortcut: "p",
    about: `Open pull requests, requested reviews, and CI check status across ${snapshot.repos.length} configured ${snapshot.repos.length === 1 ? "repository" : "repositories"}.`,
    summary: prsSummary,
    badge: {
      text: String(pulls.length),
      tone: failingCount > 0 ? "bad" : reviewCount > 0 ? "accent" : "neutral",
    },
    entries: pullEntries,
    operations: GITHUB_PRS_OPS,
    page: { blocks: buildPrsBlocks(pulls, multiRepo, "all") },
    resolveView(command: string, base: View): View | undefined {
      const m = /^packs prs tab (all|review|failing|drafts)$/.exec(command);
      if (!m) return undefined;
      const tab = m[1] as PrTab;
      return {
        ...base,
        command,
        title: `Pull requests · ${tab[0].toUpperCase()}${tab.slice(1)}`,
        blocks: buildPrsBlocks(pulls, multiRepo, tab),
      };
    },
  };

  return [issuesPack, prsPack];
}
