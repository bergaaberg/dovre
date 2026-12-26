/**
 * Independent read-only GitHub provider for the canary (#643).
 *
 * Works without Rex, constrains every request to REPO_OWNERS, keeps credentials
 * server-side via the caller's Ghe client (never falling back to another viewer),
 * performs zero GitHub writes, and projects multi-repo (2C) results into
 * composable CanaryPack definitions (`#639`).
 */
export type {
  CheckRollup,
  GitHubIssue,
  GitHubPull,
  GitHubSnapshot,
  RepoReadResult,
  RepoReadState,
  VerifyIssueResult,
  VerifyPullResult,
} from "./github/types.ts";
export { createGitHubProvider, reviewPromptFor, rollupChecks } from "./github/client.ts";
export { githubContributions } from "./github/contributions.ts";
export { toCanaryPacks } from "./github/project.ts";
export { githubFixtures } from "./github/fixtures.ts";
export { createGitHubWorkspace, reviewStateFor } from "./github/workspace.ts";
export type { PrepareReviewResult, ReviewedSession, ReviewState } from "./github/workspace.ts";
