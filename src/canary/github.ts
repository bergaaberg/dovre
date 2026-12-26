/**
 * Independent read-only GitHub provider for the canary (#643).
 *
 * Works without Rex, constrains every request to REPO_OWNERS, keeps credentials
 * server-side via the caller's Ghe client (never falling back to another viewer),
 * performs zero GitHub writes, and projects multi-repo (2C) results into
 * composable CanaryPack definitions (`#639`).
 */
import { owns } from "../owners.ts";
import type { Ghe } from "../sources/ghe.ts";
import type { BarSegment, TableRow, Tone } from "./blocks.ts";
import type { CanaryPack, Entry } from "./pack.ts";

export type CheckRollup = "passing" | "failing" | "pending" | "none";

export type GitHubIssue = {
  repo: string;
  number: number;
  title: string;
  author: string;
  url: string;
  labels: string[];
  updatedAt: string;
};

export type GitHubPull = {
  repo: string;
  number: number;
  title: string;
  author: string;
  url: string;
  branch: string;
  baseBranch: string;
  headSha: string;
  draft: boolean;
  reviewRequested: boolean;
  checks: CheckRollup;
  updatedAt: string;
};

export type RepoReadState = "ok" | "empty" | "inaccessible" | "rate_limited" | "error";

export type RepoReadResult = {
  repo: string;
  state: RepoReadState;
  issues: GitHubIssue[];
  pulls: GitHubPull[];
  truncated: boolean;
  error: string | null;
  fetchedAt: number;
};

export type GitHubSnapshot = {
  at: number;
  viewerLogin: string | null;
  repos: RepoReadResult[];
};

export type VerifyIssueResult =
  | { ok: true; issue: GitHubIssue }
  | { ok: false; reason: "unauthorized" | "closed" | "not_issue" | "unavailable"; error?: string };

export type VerifyPullResult =
  | { ok: true; pull: GitHubPull }
  | {
      ok: false;
      reason: "unauthorized" | "closed" | "head_changed" | "repo_mismatch" | "unavailable";
      currentHeadSha?: string;
      error?: string;
    };

type RawIssue = {
  number?: unknown;
  title?: unknown;
  state?: unknown;
  html_url?: unknown;
  updated_at?: unknown;
  pull_request?: unknown;
  user?: { login?: unknown } | null;
  labels?: { name?: unknown }[];
};

type RawPull = {
  number?: unknown;
  title?: unknown;
  state?: unknown;
  html_url?: unknown;
  updated_at?: unknown;
  draft?: unknown;
  user?: { login?: unknown } | null;
  requested_reviewers?: { login?: unknown }[];
  head?: { sha?: unknown; ref?: unknown } | null;
  base?: { ref?: unknown; repo?: { full_name?: unknown } | null } | null;
};

type RawCheckRuns = {
  check_runs?: { status?: unknown; conclusion?: unknown }[];
};

const REPO_RE = /^[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+$/i;
const SHA_RE = /^[a-f0-9]{40}$/;
const FAIL_CONCLUSIONS = new Set(["failure", "timed_out", "cancelled", "action_required"]);

function sanitizeText(value: unknown, max: number, fallback = ""): string {
  if (typeof value !== "string") return fallback;
  return value
    .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[<>]/g, "")
    .replace(/\bstyle\s*=/gi, "style:")
    .replace(/\b(?:javascript|data|vbscript)\s*:/gi, "")
    .trim()
    .slice(0, max) || fallback;
}

function safeHttpsUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  try {
    const u = new URL(value);
    return u.protocol === "https:" ? u.toString() : "";
  } catch {
    return "";
  }
}

function httpStatusOf(err: unknown): number | undefined {
  if (typeof err === "object" && err !== null && "status" in err && typeof (err as { status: unknown }).status === "number") {
    return (err as { status: number }).status;
  }
  const msg = err instanceof Error ? err.message : String(err);
  const m = /\b(401|403|404|429|5\d\d)\b/.exec(msg);
  return m ? Number(m[1]) : undefined;
}

function classifyError(err: unknown): { state: "inaccessible" | "rate_limited" | "error"; message: string } {
  const status = httpStatusOf(err);
  const message = sanitizeText(err instanceof Error ? err.message : String(err), 200, "GitHub request failed");
  if (status === 401 || status === 404) return { state: "inaccessible", message };
  if (status === 429 || (status === 403 && /rate.?limit/i.test(message))) return { state: "rate_limited", message };
  return { state: "error", message };
}

export function rollupChecks(data: RawCheckRuns | null | undefined): CheckRollup {
  const runs = data?.check_runs;
  if (!Array.isArray(runs) || runs.length === 0) return "none";
  if (runs.some((r) => typeof r.conclusion === "string" && FAIL_CONCLUSIONS.has(r.conclusion))) {
    return "failing";
  }
  if (runs.some((r) => r.status !== "completed")) return "pending";
  return "passing";
}

function mapIssue(repo: string, raw: RawIssue): GitHubIssue | null {
  if (raw.pull_request || raw.state !== "open" || !Number.isSafeInteger(raw.number) || (raw.number as number) < 1) {
    return null;
  }
  return {
    repo,
    number: raw.number as number,
    title: sanitizeText(raw.title, 240, "Untitled issue"),
    author: sanitizeText(raw.user?.login, 64, "unknown"),
    url: safeHttpsUrl(raw.html_url),
    labels: Array.isArray(raw.labels)
      ? raw.labels.map((l) => sanitizeText(l.name, 40)).filter(Boolean).slice(0, 6)
      : [],
    updatedAt: typeof raw.updated_at === "string" ? raw.updated_at : "",
  };
}

function mapPull(repo: string, raw: RawPull, viewerLogin: string | null, checks: CheckRollup): GitHubPull | null {
  const headSha = typeof raw.head?.sha === "string" ? raw.head.sha.toLowerCase() : "";
  const baseRepo = typeof raw.base?.repo?.full_name === "string" ? raw.base.repo.full_name.toLowerCase() : "";
  if (
    raw.state !== "open" ||
    !Number.isSafeInteger(raw.number) ||
    (raw.number as number) < 1 ||
    !SHA_RE.test(headSha) ||
    baseRepo !== repo.toLowerCase()
  ) {
    return null;
  }
  const requested = Array.isArray(raw.requested_reviewers) ? raw.requested_reviewers : [];
  const reviewRequested = viewerLogin
    ? requested.some((r) => typeof r.login === "string" && r.login.toLowerCase() === viewerLogin.toLowerCase())
    : false;
  return {
    repo,
    number: raw.number as number,
    title: sanitizeText(raw.title, 240, "Untitled pull request"),
    author: sanitizeText(raw.user?.login, 64, "unknown"),
    url: safeHttpsUrl(raw.html_url),
    branch: sanitizeText(raw.head?.ref, 120, "unknown"),
    baseBranch: sanitizeText(raw.base?.ref, 120, "main"),
    headSha,
    draft: raw.draft === true,
    reviewRequested,
    checks,
    updatedAt: typeof raw.updated_at === "string" ? raw.updated_at : "",
  };
}

async function mapWithLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export function createGitHubProvider(opts: {
  repos: readonly string[];
  owners: string;
  github: Pick<Ghe, "rest">;
  viewerLogin?: string;
  perPage?: number;
  now?: () => number;
}) {
  const now = opts.now ?? Date.now;
  const viewerLogin = opts.viewerLogin?.trim() || null;
  const perPage = Math.max(1, Math.min(50, Math.floor(opts.perPage ?? 30)));
  const repos = opts.repos.map((r) => r.trim().toLowerCase()).filter(Boolean);
  for (const repo of repos) {
    if (!REPO_RE.test(repo) || !owns(opts.owners, repo.split("/")[0])) {
      throw new Error(`Repository outside REPO_OWNERS: ${repo}`);
    }
  }
  const authorized = (repo: string) => {
    const clean = repo.trim().toLowerCase();
    return REPO_RE.test(clean) && owns(opts.owners, clean.split("/")[0]) && repos.includes(clean)
      ? clean
      : null;
  };

  async function readRepo(repo: string): Promise<RepoReadResult> {
    const fetchedAt = now();
    try {
      const [rawIssues, rawPulls] = await Promise.all([
        opts.github.rest<RawIssue[]>(`/repos/${repo}/issues?state=open&per_page=${perPage}`),
        opts.github.rest<RawPull[]>(`/repos/${repo}/pulls?state=open&per_page=${perPage}`),
      ]);
      const issues = (Array.isArray(rawIssues) ? rawIssues : [])
        .map((i) => mapIssue(repo, i))
        .filter((i): i is GitHubIssue => i !== null);
      const validRawPulls = (Array.isArray(rawPulls) ? rawPulls : []).filter(
        (p) => p.state === "open" && typeof p.head?.sha === "string" && SHA_RE.test(p.head.sha.toLowerCase()),
      );
      const pulls = await mapWithLimit(validRawPulls, 4, async (raw) => {
        const sha = (raw.head!.sha as string).toLowerCase();
        let checks: CheckRollup = "none";
        try {
          const runs = await opts.github.rest<RawCheckRuns>(`/repos/${repo}/commits/${sha}/check-runs?per_page=50`);
          checks = rollupChecks(runs);
        } catch {
          checks = "none";
        }
        return mapPull(repo, raw, viewerLogin, checks);
      });
      const cleanPulls = pulls.filter((p): p is GitHubPull => p !== null);
      const truncated =
        (Array.isArray(rawIssues) && rawIssues.length >= perPage) ||
        (Array.isArray(rawPulls) && rawPulls.length >= perPage);
      return {
        repo,
        state: issues.length === 0 && cleanPulls.length === 0 ? "empty" : "ok",
        issues,
        pulls: cleanPulls,
        truncated,
        error: null,
        fetchedAt,
      };
    } catch (err) {
      const { state, message } = classifyError(err);
      return {
        repo,
        state,
        issues: [],
        pulls: [],
        truncated: false,
        error: message,
        fetchedAt,
      };
    }
  }

  async function readAll(): Promise<GitHubSnapshot> {
    const results = await Promise.all(repos.map((r) => readRepo(r)));
    return { at: now(), viewerLogin, repos: results };
  }

  async function verifyIssue(repo: string, number: number): Promise<VerifyIssueResult> {
    const clean = authorized(repo);
    if (!clean || !Number.isSafeInteger(number) || number < 1) {
      return { ok: false, reason: "unauthorized" };
    }
    try {
      const raw = await opts.github.rest<RawIssue>(`/repos/${clean}/issues/${number}`);
      if (raw.pull_request) return { ok: false, reason: "not_issue" };
      if (raw.state !== "open") return { ok: false, reason: "closed" };
      const issue = mapIssue(clean, raw);
      return issue ? { ok: true, issue } : { ok: false, reason: "unavailable" };
    } catch (err) {
      return { ok: false, reason: "unavailable", error: classifyError(err).message };
    }
  }

  async function verifyPull(repo: string, number: number, expectedHeadSha: string): Promise<VerifyPullResult> {
    const clean = authorized(repo);
    if (!clean || !Number.isSafeInteger(number) || number < 1 || !SHA_RE.test(expectedHeadSha.toLowerCase())) {
      return { ok: false, reason: "unauthorized" };
    }
    try {
      const raw = await opts.github.rest<RawPull>(`/repos/${clean}/pulls/${number}`);
      if (raw.state !== "open") return { ok: false, reason: "closed" };
      const baseRepo = typeof raw.base?.repo?.full_name === "string" ? raw.base.repo.full_name.toLowerCase() : "";
      if (baseRepo !== clean) return { ok: false, reason: "repo_mismatch" };
      const currentSha = typeof raw.head?.sha === "string" ? raw.head.sha.toLowerCase() : "";
      if (currentSha !== expectedHeadSha.toLowerCase()) {
        return { ok: false, reason: "head_changed", currentHeadSha: currentSha || undefined };
      }
      const pull = mapPull(clean, raw, viewerLogin, "none");
      return pull ? { ok: true, pull } : { ok: false, reason: "unavailable" };
    } catch (err) {
      return { ok: false, reason: "unavailable", error: classifyError(err).message };
    }
  }

  return { repos, readRepo, readAll, verifyIssue, verifyPull };
}

/** Deterministic read-only review instruction pinned to one PR and exact head SHA. */
export function reviewPromptFor(pull: Pick<GitHubPull, "repo" | "number" | "title" | "headSha">): string {
  return [
    `Review ${pull.repo} #${pull.number} ("${pull.title}") at exact head commit ${pull.headSha}.`,
    "Inspect the diff and report concrete findings with file/line references and risks.",
    "Do not edit files, switch branches, commit, push, or post/publish anything to GitHub.",
  ].join(" ");
}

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

/** Deterministic fixtures covering ok, empty, inaccessible, rate-limited, error, and truncated repos. */
export function githubFixtures(at = 1_700_000_000_000): Record<string, GitHubSnapshot> {
  const sha1 = "a".repeat(40);
  const sha2 = "b".repeat(40);
  return {
    multiRepo: {
      at,
      viewerLogin: "andreas",
      repos: [
        {
          repo: "owner/web",
          state: "ok",
          truncated: false,
          error: null,
          fetchedAt: at,
          issues: [
            { repo: "owner/web", number: 12, title: "Fix mobile focus trap", author: "kari", url: "https://github.com/owner/web/issues/12", labels: ["bug"], updatedAt: "2026-12-26T10:00:00Z" },
          ],
          pulls: [
            { repo: "owner/web", number: 42, title: "Refine bottom sheet animation", author: "ola", url: "https://github.com/owner/web/pull/42", branch: "feat/sheet", baseBranch: "main", headSha: sha1, draft: false, reviewRequested: true, checks: "failing", updatedAt: "2026-12-26T11:00:00Z" },
          ],
        },
        {
          repo: "owner/api",
          state: "ok",
          truncated: false,
          error: null,
          fetchedAt: at,
          issues: [],
          pulls: [
            { repo: "owner/api", number: 7, title: "Harden webhook signature check", author: "ingrid", url: "https://github.com/owner/api/pull/7", branch: "fix/sig", baseBranch: "main", headSha: sha2, draft: false, reviewRequested: false, checks: "passing", updatedAt: "2026-12-26T11:30:00Z" },
          ],
        },
      ],
    },
    empty: {
      at,
      viewerLogin: "andreas",
      repos: [{ repo: "owner/empty", state: "empty", issues: [], pulls: [], truncated: false, error: null, fetchedAt: at }],
    },
    inaccessible: {
      at,
      viewerLogin: "andreas",
      repos: [{ repo: "owner/private", state: "inaccessible", issues: [], pulls: [], truncated: false, error: "HTTP 404 Not Found", fetchedAt: at }],
    },
    rateLimited: {
      at,
      viewerLogin: "andreas",
      repos: [{ repo: "owner/busy", state: "rate_limited", issues: [], pulls: [], truncated: false, error: "HTTP 429 API rate limit exceeded", fetchedAt: at }],
    },
    failed: {
      at,
      viewerLogin: "andreas",
      repos: [{ repo: "owner/broken", state: "error", issues: [], pulls: [], truncated: false, error: "HTTP 502 Bad Gateway", fetchedAt: at }],
    },
    truncated: {
      at,
      viewerLogin: "andreas",
      repos: [{
        repo: "owner/large",
        state: "ok",
        truncated: true,
        error: null,
        fetchedAt: at,
        issues: [{ repo: "owner/large", number: 1, title: "First page item", author: "dev", url: "https://github.com/owner/large/issues/1", labels: [], updatedAt: "2026-12-26T09:00:00Z" }],
        pulls: [],
      }],
    },
  };
}
