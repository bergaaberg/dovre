import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createGitHubProvider,
  githubFixtures,
  reviewPromptFor,
  rollupChecks,
  toCanaryPacks,
} from "../src/canary/github.ts";
import { viewFor, workspace } from "../src/canary/pack.ts";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);

test("rollupChecks computes failing, pending, passing, and none", () => {
  assert.equal(rollupChecks({ check_runs: [] }), "none");
  assert.equal(rollupChecks({ check_runs: [{ status: "completed", conclusion: "success" }, { status: "completed", conclusion: "skipped" }] }), "passing");
  assert.equal(rollupChecks({ check_runs: [{ status: "in_progress", conclusion: null }, { status: "completed", conclusion: "success" }] }), "pending");
  assert.equal(rollupChecks({ check_runs: [{ status: "completed", conclusion: "failure" }, { status: "in_progress", conclusion: null }] }), "failing");
});

test("createGitHubProvider reads multiple repos, rejects unauthorized owners, and classifies errors", async () => {
  assert.throws(() => createGitHubProvider({ repos: ["evil/repo"], owners: "owner", github: { rest: async () => [] as never } }));

  const provider = createGitHubProvider({
    repos: ["owner/web", "owner/api", "owner/priv", "owner/busy", "owner/down", "owner/empty"],
    owners: "owner",
    viewerLogin: "Andreas",
    perPage: 2,
    now: () => 10_000,
    github: {
      rest: async <T>(path: string): Promise<T> => {
        if (path.startsWith("/repos/owner/web/issues")) {
          return [
            { number: 1, title: "Bug <script>alert(1)</script>", state: "open", user: { login: "kari" }, html_url: "https://github.com/owner/web/issues/1", labels: [{ name: "bug" }] },
            { number: 2, title: "PR echoed in issues", state: "open", pull_request: {} },
          ] as T;
        }
        if (path.startsWith("/repos/owner/web/pulls")) {
          return [
            {
              number: 10,
              title: "Add paging",
              state: "open",
              user: { login: "ola" },
              html_url: "https://github.com/owner/web/pull/10",
              requested_reviewers: [{ login: "andreas" }],
              head: { sha: SHA_A, ref: "feat/page" },
              base: { ref: "main", repo: { full_name: "owner/web" } },
            },
          ] as T;
        }
        if (path.includes(`/repos/owner/web/commits/${SHA_A}/check-runs`)) {
          return { check_runs: [{ status: "completed", conclusion: "failure" }] } as T;
        }
        if (path.startsWith("/repos/owner/api/issues")) return [] as T;
        if (path.startsWith("/repos/owner/api/pulls")) {
          return [
            {
              number: 3,
              title: "Speed up query",
              state: "open",
              user: { login: "ingrid" },
              head: { sha: SHA_B, ref: "perf/q" },
              base: { ref: "main", repo: { full_name: "owner/api" } },
            },
          ] as T;
        }
        if (path.includes(`/repos/owner/api/commits/${SHA_B}/check-runs`)) {
          throw Object.assign(new Error("Forbidden"), { status: 403 });
        }
        if (path.startsWith("/repos/owner/priv/")) throw Object.assign(new Error("HTTP 404 Not Found"), { status: 404 });
        if (path.startsWith("/repos/owner/busy/")) throw Object.assign(new Error("HTTP 429 Too Many Requests"), { status: 429 });
        if (path.startsWith("/repos/owner/down/")) throw Object.assign(new Error("HTTP 502 Bad Gateway"), { status: 502 });
        if (path.startsWith("/repos/owner/empty/")) return [] as T;
        throw new Error("Unexpected path " + path);
      },
    },
  });

  const snap = await provider.readAll();
  const byRepo = new Map(snap.repos.map((r) => [r.repo, r]));

  assert.equal(byRepo.get("owner/web")?.state, "ok");
  assert.equal(byRepo.get("owner/web")?.truncated, true);
  assert.equal(byRepo.get("owner/web")?.issues.length, 1);
  assert.doesNotMatch(byRepo.get("owner/web")!.issues[0].title, /[<>]/);
  assert.equal(byRepo.get("owner/web")?.pulls[0].checks, "failing");
  assert.equal(byRepo.get("owner/web")?.pulls[0].reviewRequested, true);

  assert.equal(byRepo.get("owner/api")?.pulls[0].checks, "none");
  assert.equal(byRepo.get("owner/priv")?.state, "inaccessible");
  assert.equal(byRepo.get("owner/busy")?.state, "rate_limited");
  assert.equal(byRepo.get("owner/down")?.state, "error");
  assert.equal(byRepo.get("owner/empty")?.state, "empty");

  // Composable packs validate cleanly through workspace() (#639 + #642).
  const packs = toCanaryPacks(snap);
  const views = workspace("GitHub test", packs, () => [
    { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
    { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
  ]);
  assert.equal(viewFor(views, "packs prs show web-10")?.blocks?.[0]?.kind, "properties");
  assert.equal(viewFor(views, "packs issues show web-1")?.title, "Bug scriptalert(1)/script");
});

test("verifyIssue, verifyPull, and reviewPromptFor enforce exact revision and read-only rules", async () => {
  const issue = { number: 5, title: "Fix crash", state: "open" };
  const pull = {
    number: 8,
    title: "Refactor router",
    state: "open",
    head: { sha: SHA_A, ref: "refactor" },
    base: { ref: "main", repo: { full_name: "owner/demo" } },
  };
  const provider = createGitHubProvider({
    repos: ["owner/demo"],
    owners: "owner",
    github: {
      rest: async <T>(path: string): Promise<T> => {
        if (path === "/repos/owner/demo/issues/5") return issue as T;
        if (path === "/repos/owner/demo/pulls/8") return pull as T;
        throw new Error("Not found");
      },
    },
  });

  assert.equal((await provider.verifyIssue("other/repo", 5)).ok, false);
  assert.equal((await provider.verifyIssue("owner/demo", 5)).ok, true);
  issue.state = "closed";
  const closedIssue = await provider.verifyIssue("owner/demo", 5);
  assert.equal(closedIssue.ok, false);
  if (!closedIssue.ok) assert.equal(closedIssue.reason, "closed");

  const okPull = await provider.verifyPull("owner/demo", 8, SHA_A);
  assert.equal(okPull.ok, true);
  if (okPull.ok) {
    const prompt = reviewPromptFor(okPull.pull);
    assert.match(prompt, /owner\/demo #8/);
    assert.match(prompt, new RegExp(SHA_A));
    assert.match(prompt, /Do not edit files/);
  }
  pull.head.sha = SHA_B;
  const stale = await provider.verifyPull("owner/demo", 8, SHA_A);
  assert.equal(stale.ok, false);
  if (!stale.ok) {
    assert.equal(stale.reason, "head_changed");
    assert.equal(stale.currentHeadSha, SHA_B);
  }
  pull.state = "closed";
  const closedPull = await provider.verifyPull("owner/demo", 8, SHA_B);
  assert.equal(closedPull.ok, false);
  if (!closedPull.ok) assert.equal(closedPull.reason, "closed");
});

test("githubFixtures covers all states and projects cleanly into workspace()", () => {
  const fixtures = githubFixtures();
  for (const [name, snap] of Object.entries(fixtures)) {
    const packs = toCanaryPacks(snap);
    const views = workspace(name, packs, () => [
      { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
      { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
    ]);
    assert.ok(viewFor(views, "packs prs"), `${name} has prs view`);
    assert.ok(viewFor(views, "packs issues"), `${name} has issues view`);
  }
});
