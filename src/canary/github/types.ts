export type CheckRollup = "passing" | "failing" | "pending" | "none";

export type GitHubIssue = {
  repo: string;
  number: number;
  title: string;
  author: string;
  url: string;
  labels: string[];
  body?: string;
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
  isFork?: boolean;
  body?: string;
  filesChanged?: number;
  additions?: number;
  deletions?: number;
  diff?: string;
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

export type RawIssue = {
  number?: unknown;
  title?: unknown;
  state?: unknown;
  html_url?: unknown;
  updated_at?: unknown;
  pull_request?: unknown;
  user?: { login?: unknown } | null;
  labels?: { name?: unknown }[];
  body?: unknown;
};

export type RawPull = {
  number?: unknown;
  title?: unknown;
  state?: unknown;
  html_url?: unknown;
  updated_at?: unknown;
  draft?: unknown;
  user?: { login?: unknown } | null;
  requested_reviewers?: { login?: unknown }[];
  head?: { sha?: unknown; ref?: unknown; repo?: { full_name?: unknown } | null } | null;
  base?: { ref?: unknown; repo?: { full_name?: unknown } | null } | null;
  body?: unknown;
};

export type RawCheckRuns = {
  check_runs?: { status?: unknown; conclusion?: unknown }[];
};

export type RawPullFile = {
  filename?: unknown;
  status?: unknown;
  additions?: unknown;
  deletions?: unknown;
  patch?: unknown;
};
