import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { createGitHubWorkspace, githubContributions, githubFixtures, reviewStateFor, type ReviewedSession } from "../src/canary/github.ts";
import { plain } from "../src/canary/model.ts";
import { renderWorkspacePage } from "../src/canary/view.ts";

const sha1 = "a".repeat(40);
const sha2 = "b".repeat(40);

function fakeGitHub(opts?: {
  headSha?: string;
  state?: string;
  fork?: boolean;
  failStatus?: number;
}) {
  const pull = {
    number: 42,
    title: "Tighten CSP headers",
    state: opts?.state ?? "open",
    html_url: "https://github.com/owner/web/pull/42",
    updated_at: "2026-12-26T11:00:00Z",
    draft: false,
    user: { login: "ola" },
    requested_reviewers: [{ login: "andreas" }],
    head: { sha: opts?.headSha ?? sha1, ref: "fix/csp", repo: { full_name: opts?.fork ? "contrib/web" : "owner/web" } },
    base: { ref: "main", repo: { full_name: "owner/web" } },
  };
  const issue = {
    number: 12,
    title: "Fix mobile focus trap",
    state: "open",
    html_url: "https://github.com/owner/web/issues/12",
    updated_at: "2026-12-26T10:00:00Z",
    user: { login: "kari" },
    labels: [{ name: "bug" }],
  };
  return {
    pull,
    issue,
    client: {
      rest: async <T>(path: string): Promise<T> => {
        if (opts?.failStatus) {
          throw Object.assign(new Error(`HTTP ${opts.failStatus}`), { status: opts.failStatus });
        }
        if (path.includes("/issues?")) return [issue] as T;
        if (path.includes("/pulls?")) return [pull] as T;
        if (path.includes("/check-runs")) {
          return { check_runs: [{ status: "completed", conclusion: "failure" }] } as T;
        }
        if (path.endsWith("/pulls/42")) return pull as T;
        if (path.endsWith("/issues/12")) return issue as T;
        throw new Error(`Unexpected path: ${path}`);
      },
    },
  };
}

test("standalone GitHub workspace works without Rex across Workspace, Terminal, CLI, JSON, and Now/Today", async () => {
  const gh = fakeGitHub({ fork: true });
  const ws = await createGitHubWorkspace({
    repos: ["owner/web"],
    owners: "owner",
    github: gh.client,
    viewerLogin: "andreas",
    timeZone: "Europe/Oslo",
    now: () => Date.parse("2026-12-26T12:00:00Z"),
  });
  const views = ws.current();
  const pr = views.get("packs prs show 42")!;
  assert.equal(pr.rex, undefined);

  const html = String(renderWorkspacePage(views, pr, false, false, "packs prs"));
  assert.match(html, /class="cx-props"/);
  assert.match(html, /Fresh review/);
  assert.match(html, /Fork PR \(read-only\)/);
  assert.doesNotMatch(html, /Review in Rex/);

  const prsHtml = String(renderWorkspacePage(views, views.get("packs prs")!, false));
  assert.match(prsHtml, /class="cx-metrics"/);
  assert.match(prsHtml, /class="cx-bar-svg"/);
  assert.match(prsHtml, /class="cx-table-wrap"/);
  assert.match(prsHtml, /class="cx-col-secondary"/);

  const termHtml = String(renderWorkspacePage(views, views.get("packs prs")!, true));
  assert.match(termHtml, /data-number="1"/);

  const cli = plain(views.get("now")!);
  assert.match(cli, /Tighten CSP headers/);

  const app = createWorkspaceApp((_, q) => q, "tok", views);
  const jsonRes = await app.request("http://localhost/api/view?q=packs+prs+show+42", {
    headers: { Cookie: "dovre_canary=tok" },
  });
  assert.equal(jsonRes.status, 200);
  const json = await jsonRes.json();
  assert.equal(json.command, "packs prs show 42");
});

test("revision-aware review distinguishes fresh, current SHA resume, and new commits, and blocks stale/closed launches", async () => {
  const gh = fakeGitHub({ headSha: sha1 });
  const sessions = new Map<string, ReviewedSession>();
  const ws = await createGitHubWorkspace({
    repos: ["owner/web"],
    owners: "owner",
    github: gh.client,
    rexAgents: ["claude", "codex"],
    reviewedSessions: () => sessions,
    now: () => Date.parse("2026-12-26T12:00:00Z"),
  });

  // Fresh review.
  const fresh = await ws.verifyAndPrepareReview("owner/web", 42, sha1);
  assert.equal(fresh.ok, true);
  if (fresh.ok) {
    assert.equal(fresh.reviewState.kind, "fresh");
    assert.equal(fresh.canResumePane, false);
    assert.match(fresh.prompt, new RegExp(sha1));
    assert.match(fresh.prompt, /Do not edit files/);
  }

  // Matching SHA enables resume.
  sessions.set("owner/web#42", { pane: "block:abc", headSha: sha1, agent: "claude" });
  await ws.refresh();
  assert.equal(ws.current().get("packs prs show 42")?.rex?.kind, "resume");
  const current = await ws.verifyAndPrepareReview("owner/web", 42, sha1);
  assert.equal(current.ok && current.canResumePane, true);

  // New commits flag new_commits and refuse stale head launch.
  gh.pull.head.sha = sha2;
  await ws.refresh();
  assert.equal(ws.current().get("packs prs show 42")?.rex?.kind, "review");
  assert.equal(reviewStateFor({ headSha: sha2, isFork: false }, sessions.get("owner/web#42")).kind, "new_commits");
  const prDetailHtml = String(renderWorkspacePage(ws.current(), ws.current().get("packs prs show 42")!, false, false, "packs prs"));
  assert.match(prDetailHtml, /New commits since aaaaaaa/);

  const stale = await ws.verifyAndPrepareReview("owner/web", 42, sha1);
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.equal(stale.reason, "head_changed");

  // Closed PR rejected.
  gh.pull.state = "closed";
  const closed = await ws.verifyAndPrepareReview("owner/web", 42, sha2);
  assert.equal(closed.ok, false);
  if (!closed.ok) assert.equal(closed.reason, "closed");

  // Owner isolation rejected.
  const wrongOwner = await ws.verifyAndPrepareReview("other/web", 42, sha2);
  assert.equal(wrongOwner.ok, false);
  if (!wrongOwner.ok) assert.equal(wrongOwner.reason, "unauthorized");
});

test("githubContributions marks inaccessible and rate-limited repos as stale", async () => {
  const fixtures = githubFixtures();
  const [inacc] = githubContributions(fixtures.inaccessible);
  assert.equal(inacc.stale, true);
  assert.match(inacc.staleNote ?? "", /inaccessible/);

  const [rl] = githubContributions(fixtures.rateLimited);
  assert.equal(rl.stale, true);
  assert.match(rl.staleNote ?? "", /rate_limited/);

  const [multi] = githubContributions(fixtures.multiRepo);
  assert.equal(multi.stale, false);
  assert.ok((multi.attention ?? []).some((a) => a.kind === "failed_checks"));
  assert.ok((multi.agenda ?? []).length === 1);
});
