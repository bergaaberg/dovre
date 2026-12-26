import type { GitHubSnapshot } from "./types.ts";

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
