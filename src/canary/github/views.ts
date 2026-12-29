/**
 * Composable block & filter-tab builders for GitHub Issues and PRs (#706).
 */
import { BLOCK_LIMITS, type BarSegment, type Block, type TableRow, type TabsBlock, type Tone } from "../blocks.ts";
import type { OperationSpec } from "../operations.ts";
import type { CheckRollup, GitHubIssue, GitHubPull } from "./types.ts";

export type PrTab = "all" | "review" | "failing" | "drafts";

const CHECK_TONE: Record<CheckRollup, Tone> = {
  passing: "ok",
  failing: "bad",
  pending: "warn",
  none: "neutral",
};

export function repoSlug(repo: string): string {
  return (repo.split("/").pop() ?? repo).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "repo";
}

export function githubRecordId(repo: string, number: number, multiRepo: boolean): string {
  if (!multiRepo) return String(number);
  const slug = repo.split("/").pop()!.replace(/[^a-zA-Z0-9-]/g, "-");
  return `${slug}-${number}`;
}

export const GITHUB_ISSUES_OPS: readonly OperationSpec[] = [
  {
    id: "issues.tab",
    command: "packs issues tab",
    title: "Issues by repo",
    summary: "Filter open issues by repository slug",
    pack: "issues",
    params: [{ name: "repo", kind: "token", help: "Repository slug" }],
  },
];

export const GITHUB_PRS_OPS: readonly OperationSpec[] = [
  {
    id: "prs.tab",
    command: "packs prs tab",
    title: "Filter pull requests",
    summary: "Filter open pull requests by status tab",
    pack: "prs",
    params: [{ name: "tab", kind: "enum", values: ["all", "review", "failing", "drafts"], help: "Tab name" }],
  },
];

/** The most a bar takes: the biggest, and the rest as one. A longer bar would cost the whole pack its page. */
function biggest(segments: readonly BarSegment[]): BarSegment[] {
  const max = BLOCK_LIMITS.maxBarSegments;
  if (segments.length <= max) return [...segments];
  const sorted = segments.toSorted((a, b) => b.value - a.value);
  const rest = sorted.slice(max - 1);
  return [...sorted.slice(0, max - 1), { label: `${rest.length} others`, value: rest.reduce((n, s) => n + s.value, 0), tone: "neutral" }];
}

/** The rows a table takes, and a title that says when that isn't all of them. */
function firstRows(title: string, rows: TableRow[]): { title: string; rows: TableRow[] } {
  const max = BLOCK_LIMITS.maxTableRows;
  return rows.length > max ? { title: `${title}, first ${max} of ${rows.length}`, rows: rows.slice(0, max) } : { title, rows };
}

export function buildIssuesBlocks(
  allIssues: readonly GitHubIssue[],
  repos: readonly string[],
  activeSlug = "all",
): Block[] {
  const multiRepo = repos.length > 1;
  const filtered = activeSlug === "all"
    ? allIssues
    : allIssues.filter((i) => repoSlug(i.repo) === activeSlug);
  const labeled = filtered.filter((i) => i.labels.length > 0).length;

  const repoTabs: TabsBlock["items"] = [
    { label: "All", command: "packs issues", count: allIssues.length, active: activeSlug === "all" },
    ...(multiRepo
      ? repos.slice(0, 6).map((r) => {
          const slug = repoSlug(r);
          return {
            label: r.split("/").pop() ?? r,
            command: `packs issues tab ${slug}`,
            count: allIssues.filter((i) => i.repo === r).length,
            active: activeSlug === slug,
          };
        })
      : []),
  ];

  const repoSegments: BarSegment[] = multiRepo
    ? repos
        .map((r) => ({
          label: r.split("/").pop() ?? r,
          value: allIssues.filter((i) => i.repo === r).length,
          tone: "accent" as const,
          command: `packs issues tab ${repoSlug(r)}`,
        }))
        .filter((s) => s.value > 0)
    : [];

  const rows: TableRow[] = filtered.map((issue) => {
    const id = githubRecordId(issue.repo, issue.number, multiRepo);
    return {
      id,
      command: `packs issues show ${id}`,
      cells: {
        title: issue.title,
        repo: issue.repo,
        author: issue.author,
        labels: issue.labels.join(", ") || "—",
      },
      summary: `${issue.title} · ${issue.repo} #${issue.number}`,
    };
  });

  return [
    ...(repoTabs.length > 1 ? [{ kind: "tabs" as const, title: "Repositories", items: repoTabs }] : []),
    {
      kind: "metrics",
      title: "Issues",
      items: [
        { label: "Open", value: String(filtered.length), tone: filtered.length > 0 ? "accent" : "ok" },
        { label: "Labeled", value: String(labeled) },
        { label: "Repositories", value: String(repos.length) },
      ],
    },
    ...(repoSegments.length > 1 ? [{ kind: "bar" as const, title: "By repository", segments: biggest(repoSegments) }] : []),
    {
      kind: "table",
      ...firstRows(activeSlug === "all" ? "Open issues" : `Open issues (${activeSlug})`, rows),
      columns: [
        { key: "title", label: "Issue", priority: "primary" },
        { key: "repo", label: "Repo", priority: "secondary" },
        { key: "author", label: "Author", priority: "secondary" },
        { key: "labels", label: "Labels", priority: "secondary" },
      ],
      empty: "No open issues.",
    },
  ];
}

export function buildPrsBlocks(
  allPulls: readonly GitHubPull[],
  multiRepo: boolean,
  activeTab: PrTab = "all",
): Block[] {
  const reviewCount = allPulls.filter((p) => p.reviewRequested).length;
  const failingCount = allPulls.filter((p) => p.checks === "failing").length;
  const draftCount = allPulls.filter((p) => p.draft).length;
  const passingCount = allPulls.filter((p) => p.checks === "passing").length;

  const filtered = activeTab === "review"
    ? allPulls.filter((p) => p.reviewRequested)
    : activeTab === "failing"
      ? allPulls.filter((p) => p.checks === "failing")
      : activeTab === "drafts"
        ? allPulls.filter((p) => p.draft)
        : allPulls;

  const tabs: TabsBlock["items"] = [
    { label: "All", command: "packs prs", count: allPulls.length, active: activeTab === "all" },
    { label: "Review requested", command: "packs prs tab review", count: reviewCount, active: activeTab === "review", tone: reviewCount > 0 ? "accent" : "neutral" },
    { label: "Failing", command: "packs prs tab failing", count: failingCount, active: activeTab === "failing", tone: failingCount > 0 ? "bad" : "neutral" },
    { label: "Drafts", command: "packs prs tab drafts", count: draftCount, active: activeTab === "drafts" },
  ];

  const counts = {
    passing: passingCount,
    failing: failingCount,
    pending: allPulls.filter((p) => p.checks === "pending").length,
    none: allPulls.filter((p) => p.checks === "none").length,
  };
  const barSegments: BarSegment[] = (["passing", "failing", "pending", "none"] as const)
    .filter((k) => counts[k] > 0)
    .map((k) => ({ label: k[0].toUpperCase() + k.slice(1), value: counts[k], tone: CHECK_TONE[k] }));

  const prRows: TableRow[] = filtered.map((pull) => {
    const id = githubRecordId(pull.repo, pull.number, multiRepo);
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

  return [
    { kind: "tabs", title: "Filter pull requests", items: tabs },
    {
      kind: "metrics",
      title: "Pull requests",
      items: [
        { label: "Open", value: String(allPulls.length) },
        { label: "Review requested", value: String(reviewCount), tone: reviewCount > 0 ? "accent" : "neutral", command: "packs prs tab review" },
        { label: "Failing checks", value: String(failingCount), tone: failingCount > 0 ? "bad" : "neutral", command: "packs prs tab failing" },
        { label: "Passing", value: String(passingCount), tone: passingCount > 0 ? "ok" : "neutral" },
      ],
    },
    ...(barSegments.length > 0 ? [{ kind: "bar" as const, title: "Check status", segments: barSegments }] : []),
    {
      kind: "table",
      ...firstRows("Open pull requests", prRows),
      columns: [
        { key: "title", label: "Title", priority: "primary" },
        { key: "repo", label: "Repo", priority: "secondary" },
        { key: "author", label: "Author", priority: "secondary" },
        { key: "checks", label: "Checks", priority: "primary" },
      ],
      empty: "No matching pull requests.",
    },
  ];
}
