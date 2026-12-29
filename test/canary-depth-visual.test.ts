import assert from "node:assert/strict";
import { test } from "node:test";
import { githubPacks, type GitHubSnapshot } from "../src/canary/github.ts";
import { viewFor, workspace, type View } from "../src/canary/pack.ts";
import { projectHomeViews } from "../src/canary/projections.ts";
import { renderWorkspacePage } from "../src/canary/view.ts";

const NOW = Date.UTC(2026, 11, 27, 12, 0, 0);

function sampleGitHub(): GitHubSnapshot {
  return {
    at: NOW,
    viewerLogin: "alice",
    repos: [
      {
        repo: "owner/web",
        state: "ok",
        truncated: false,
        error: null,
        fetchedAt: NOW,
        issues: [
          { repo: "owner/web", number: 1, title: "Fix menu", author: "alice", url: "https://github.com/owner/web/issues/1", labels: ["bug"], updatedAt: "2026-12-27T10:00:00Z" },
        ],
        pulls: [
          { repo: "owner/web", number: 10, title: "Broken CI PR", author: "bob", url: "https://github.com/owner/web/pull/10", branch: "fix", baseBranch: "main", headSha: "a".repeat(40), draft: false, reviewRequested: true, checks: "failing", updatedAt: "2026-12-27T10:00:00Z" },
        ],
      },
      {
        repo: "owner/api",
        state: "ok",
        truncated: false,
        error: null,
        fetchedAt: NOW,
        issues: [
          { repo: "owner/api", number: 2, title: "Add rate limit", author: "bob", url: "https://github.com/owner/api/issues/2", labels: [], updatedAt: "2026-12-27T11:00:00Z" },
        ],
        pulls: [
          { repo: "owner/api", number: 20, title: "WIP refactor", author: "alice", url: "https://github.com/owner/api/pull/20", branch: "wip", baseBranch: "main", headSha: "b".repeat(40), draft: true, reviewRequested: false, checks: "passing", updatedAt: "2026-12-27T11:00:00Z" },
        ],
      },
    ],
  };
}

test("Now overview has clickable metrics plus Up next and Recent activity tables", () => {
  const { now } = projectHomeViews(
    [
      {
        packId: "tasks",
        packName: "Tasks",
        attention: [{ id: "a1", kind: "blocked_agent", title: "Agent waiting", timestamp: NOW }],
        agenda: [{ id: "g1", title: "Ship release", dueAt: NOW - 60_000 }],
        activity: [{ id: "e1", title: "Merged PR", timestamp: NOW - 120_000 }],
      },
    ],
    { now: NOW, timeZone: "UTC" },
  );
  const metrics = now.blocks!.find((b) => b.kind === "metrics");
  assert.ok(metrics && metrics.kind === "metrics");
  assert.equal(metrics.items[0]!.command, "needs");
  assert.equal(metrics.items[2]!.command, "today");
  const titles = now.blocks!.filter((b) => b.kind === "table").map((b) => b.title);
  assert.deepEqual(titles, ["Needs attention", "Up next", "Recent activity"]);
});

test("Issues and PRs packs expose filter tabs, badges, sidebar counts, Status pill, and data-tone metrics", () => {
  const packs = githubPacks(sampleGitHub());
  const views = workspace("Depth", packs, () => {
    const home = projectHomeViews([], { now: NOW, timeZone: "UTC" });
    const status: View = {
      command: "status",
      title: "System status",
      summary: "1 stale · 2 healthy",
      layout: "list",
      sections: [],
    };
    return [home.now, home.today, home.needs, status];
  });

  // Issues repo tab filtering
  const webIssues = viewFor(views, "packs issues tab web");
  assert.ok(webIssues);
  const webText = JSON.stringify(webIssues.blocks);
  assert.match(webText, /Fix menu/);
  assert.doesNotMatch(webText, /Add rate limit/);

  // PRs status tab filtering
  const failingPrs = viewFor(views, "packs prs tab failing");
  assert.ok(failingPrs);
  assert.match(JSON.stringify(failingPrs.blocks), /Broken CI PR/);
  assert.doesNotMatch(JSON.stringify(failingPrs.blocks), /WIP refactor/);

  const draftPrs = viewFor(views, "packs prs tab drafts");
  assert.ok(draftPrs);
  assert.match(JSON.stringify(draftPrs.blocks), /WIP refactor/);
  assert.doesNotMatch(JSON.stringify(draftPrs.blocks), /Broken CI PR/);

  // Rendered HTML has sidebar count badges, Status pill, data-tone metrics, zero inline styles
  const prsHtml = String(renderWorkspacePage(views, views.get("packs prs")!, false));
  assert.match(prsHtml, /class="cx-nav-count" data-tone="bad">2<\/span>/);
  assert.match(prsHtml, /class="cx-status-pill" data-tone="warn">Stale<\/span>/);
  assert.match(prsHtml, /class="cx-metric" data-tone="bad"/);
  assert.match(prsHtml, /class="cx-tabs-bar"/);
  assert.doesNotMatch(prsHtml, /\sstyle="/i);
});

test("many repos and many issues are cut to what a page takes, and it says so", () => {
  const sample = sampleGitHub();
  const many = (repo: string, n: number) => Array.from({ length: n }, (_, i) => ({ repo, number: i + 1, title: `Item ${i + 1}`, author: "alice", url: `https://github.com/${repo}/issues/${i + 1}`, labels: [], updatedAt: "2026-12-27T10:00:00Z" }));
  const packsFor = (repos: number, each: (r: number) => number) => githubPacks({
    ...sample,
    repos: Array.from({ length: repos }, (_, r) => {
      const repo = `owner/r${r}`;
      const items = many(repo, each(r));
      return { ...sample.repos[0]!, repo, issues: items, pulls: items.map((i) => ({ ...sample.repos[0]!.pulls[0]!, ...i })) };
    }),
  });
  const pageOf = (packs: ReturnType<typeof githubPacks>, command: string) =>
    viewFor(workspace("Many", packs, () => { const h = projectHomeViews([], { now: NOW, timeZone: "UTC" }); return [h.now, h.today, h.needs]; }), command)!.blocks!;
  const barOf = (repos: number) => {
    const bar = pageOf(packsFor(repos, (r) => r + 1), "packs issues").find((b) => b.kind === "bar");
    assert.ok(bar?.kind === "bar");
    return bar.segments;
  };
  assert.equal(barOf(8).length, 8);
  const cut = barOf(12);
  assert.deepEqual(cut.map((s) => [s.label, s.value]), [["r11", 12], ["r10", 11], ["r9", 10], ["r8", 9], ["r7", 8], ["r6", 7], ["r5", 6], ["5 others", 15]]);
  assert.equal(cut.at(-1)!.command, undefined);

  const full = packsFor(12, () => 30);
  for (const [command, title] of [["packs issues", "Open issues, first 200 of 360"], ["packs prs", "Open pull requests, first 200 of 360"]] as const) {
    const table = pageOf(full, command).find((b) => b.kind === "table");
    assert.ok(table?.kind === "table");
    assert.equal(table.title, title);
    assert.equal(table.rows.length, 200);
  }
});
