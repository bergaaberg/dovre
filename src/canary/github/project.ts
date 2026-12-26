import type { BarSegment, TableRow, Tone } from "../blocks.ts";
import type { CanaryPack, Entry } from "../pack.ts";
import type { CheckRollup, GitHubSnapshot } from "./types.ts";

function recordIdFor(repo: string, number: number, multiRepo: boolean): string {
  if (!multiRepo) return String(number);
  const slug = repo.split("/").pop()!.replace(/[^a-zA-Z0-9-]/g, "-");
  return `${slug}-${number}`;
}

const CHECK_TONE: Record<CheckRollup, Tone> = {
  passing: "ok",
  failing: "bad",
  pending: "warn",
  none: "neutral",
};

/** Project a GitHubSnapshot into composable `issues` and `prs` CanaryPacks (`#639`). */
export function toCanaryPacks(snapshot: GitHubSnapshot): CanaryPack[] {
  const multiRepo = snapshot.repos.length > 1;
  const issues = snapshot.repos.flatMap((r) => r.issues);
  const pulls = snapshot.repos.flatMap((r) => r.pulls);
  const failedRepos = snapshot.repos.filter((r) => r.state !== "ok" && r.state !== "empty");

  const issueEntries: Entry[] = issues.map((issue) => ({
    id: recordIdFor(issue.repo, issue.number, multiRepo),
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
  }));

  const pullEntries: Entry[] = pulls.map((pull) => ({
    id: recordIdFor(pull.repo, pull.number, multiRepo),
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
    ],
  }));

  const counts = {
    passing: pulls.filter((p) => p.checks === "passing").length,
    failing: pulls.filter((p) => p.checks === "failing").length,
    pending: pulls.filter((p) => p.checks === "pending").length,
    none: pulls.filter((p) => p.checks === "none").length,
  };
  const barSegments: BarSegment[] = (["passing", "failing", "pending", "none"] as const)
    .filter((k) => counts[k] > 0)
    .map((k) => ({ label: k[0].toUpperCase() + k.slice(1), value: counts[k], tone: CHECK_TONE[k] }));

  const prRows: TableRow[] = pulls.map((pull) => {
    const id = recordIdFor(pull.repo, pull.number, multiRepo);
    return {
      id,
      command: `packs prs show ${id}`,
      cells: {
        title: pull.title,
        repo: pull.repo,
        author: pull.author,
        checks: pull.checks,
      },
      tones: { checks: CHECK_TONE[pull.checks] },
      summary: `${pull.title} · ${pull.repo} #${pull.number} · ${pull.checks}`,
    };
  });

  const issuesSummary =
    failedRepos.length === snapshot.repos.length && issues.length === 0
      ? "GitHub unavailable"
      : `${issues.length} open${failedRepos.length ? ` · ${failedRepos.length} repo failed` : ""}`;
  const prsSummary =
    failedRepos.length === snapshot.repos.length && pulls.length === 0
      ? "GitHub unavailable"
      : `${pulls.length} open${counts.failing ? ` · ${counts.failing} failing` : ""}`;

  const issuesPack: CanaryPack = {
    id: "issues",
    name: "Issues",
    icon: "tasks",
    shortcut: "i",
    about: `Open issues across ${snapshot.repos.length} configured ${snapshot.repos.length === 1 ? "repository" : "repositories"}.`,
    summary: issuesSummary,
    entries: issueEntries,
  };

  const prsPack: CanaryPack = {
    id: "prs",
    name: "Pull requests",
    icon: "pr",
    shortcut: "p",
    about: `Open pull requests, requested reviews, and CI check status across ${snapshot.repos.length} configured ${snapshot.repos.length === 1 ? "repository" : "repositories"}.`,
    summary: prsSummary,
    entries: pullEntries,
    page: {
      blocks: [
        {
          kind: "metrics",
          title: "Pull requests",
          items: [
            { label: "Open", value: String(pulls.length) },
            { label: "Review requested", value: String(pulls.filter((p) => p.reviewRequested).length), tone: "accent" },
            { label: "Failing checks", value: String(counts.failing), tone: counts.failing ? "bad" : "neutral" },
            { label: "Passing", value: String(counts.passing), tone: counts.passing ? "ok" : "neutral" },
          ],
        },
        ...(barSegments.length > 0 ? [{ kind: "bar" as const, title: "Check status", segments: barSegments }] : []),
        {
          kind: "table",
          title: "Open pull requests",
          columns: [
            { key: "title", label: "Title", priority: "primary" },
            { key: "repo", label: "Repo", priority: "secondary" },
            { key: "author", label: "Author", priority: "secondary" },
            { key: "checks", label: "Checks", priority: "primary" },
          ],
          rows: prRows,
          empty: "No open pull requests.",
        },
      ],
    },
  };

  return [issuesPack, prsPack];
}
