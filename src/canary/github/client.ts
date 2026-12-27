import { owns } from "../../owners.ts";
import type { Ghe } from "../../sources/ghe.ts";
import type {
  CheckRollup,
  GitHubIssue,
  GitHubPull,
  GitHubSnapshot,
  RawCheckRuns,
  RawIssue,
  RawPull,
  RawPullFile,
  RepoReadResult,
  VerifyIssueResult,
  VerifyPullResult,
} from "./types.ts";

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

function sanitizeMarkdown(value: unknown, max = 6000): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value
    .replace(/\r\n/g, "\n")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "")
    .trim()
    .slice(0, max);
  return cleaned || undefined;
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
  const body = sanitizeMarkdown(raw.body);
  return {
    repo,
    number: raw.number as number,
    title: sanitizeText(raw.title, 240, "Untitled issue"),
    author: sanitizeText(raw.user?.login, 64, "unknown"),
    url: safeHttpsUrl(raw.html_url),
    labels: Array.isArray(raw.labels)
      ? raw.labels.map((l) => sanitizeText(l.name, 40)).filter(Boolean).slice(0, 6)
      : [],
    ...(body ? { body } : {}),
    updatedAt: typeof raw.updated_at === "string" ? raw.updated_at : "",
  };
}

function buildPullDiffStats(rawFiles: unknown): {
  filesChanged: number;
  additions: number;
  deletions: number;
  diff?: string;
} | undefined {
  if (!Array.isArray(rawFiles) || rawFiles.length === 0) return undefined;
  let additions = 0;
  let deletions = 0;
  const chunks: string[] = [];
  let bytes = 0;
  const MAX_DIFF_BYTES = 12_000;
  for (const raw of rawFiles as RawPullFile[]) {
    if (!raw || typeof raw !== "object") continue;
    const fname = sanitizeText(raw.filename, 180);
    if (!fname) continue;
    if (typeof raw.additions === "number" && Number.isFinite(raw.additions) && raw.additions >= 0) additions += Math.trunc(raw.additions);
    if (typeof raw.deletions === "number" && Number.isFinite(raw.deletions) && raw.deletions >= 0) deletions += Math.trunc(raw.deletions);
    if (bytes >= MAX_DIFF_BYTES) continue;
    let chunk = "";
    if (typeof raw.patch === "string" && raw.patch.trim()) {
      const cleaned = raw.patch
        .replace(/\r\n/g, "\n")
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, "");
      chunk = `diff --git a/${fname} b/${fname}\n--- a/${fname}\n+++ b/${fname}\n${cleaned}`;
    } else if (raw.status === "modified" || raw.status === "added" || raw.status === "removed") {
      chunk = `diff --git a/${fname} b/${fname}\nBinary files a/${fname} and b/${fname} differ`;
    }
    if (!chunk) continue;
    const remaining = MAX_DIFF_BYTES - bytes;
    const clipped = chunk.length > remaining ? chunk.slice(0, remaining) : chunk;
    chunks.push(clipped);
    bytes += clipped.length + 1;
  }
  const diff = chunks.length > 0 ? chunks.join("\n") : undefined;
  return { filesChanged: rawFiles.length, additions, deletions, ...(diff ? { diff } : {}) };
}

function mapPull(
  repo: string,
  raw: RawPull,
  viewerLogin: string | null,
  checks: CheckRollup,
  diffStats?: { filesChanged: number; additions: number; deletions: number; diff?: string },
): GitHubPull | null {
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
  const headRepo = typeof raw.head?.repo?.full_name === "string" ? raw.head.repo.full_name.toLowerCase() : "";
  const isFork = Boolean(headRepo && headRepo !== repo.toLowerCase());
  const requested = Array.isArray(raw.requested_reviewers) ? raw.requested_reviewers : [];
  const reviewRequested = viewerLogin
    ? requested.some((r) => typeof r.login === "string" && r.login.toLowerCase() === viewerLogin.toLowerCase())
    : false;
  const body = sanitizeMarkdown(raw.body);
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
    isFork,
    ...(body ? { body } : {}),
    ...(diffStats ? diffStats : {}),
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
        let diffStats: { filesChanged: number; additions: number; deletions: number; diff?: string } | undefined;
        if (validRawPulls.indexOf(raw) < 8 && Number.isSafeInteger(raw.number) && (raw.number as number) > 0) {
          try {
            const files = await opts.github.rest<RawPullFile[]>(`/repos/${repo}/pulls/${raw.number}/files?per_page=20`);
            diffStats = buildPullDiffStats(files);
          } catch {
            diffStats = undefined;
          }
        }
        return mapPull(repo, raw, viewerLogin, checks, diffStats);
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
      return { repo, state, issues: [], pulls: [], truncated: false, error: message, fetchedAt };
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
