import assert from "node:assert/strict";
import { test } from "node:test";
import { githubPacks, type GitHubSnapshot } from "../src/canary/github.ts";
import { navigation } from "../src/canary/navigation.ts";
import { workspace, type View } from "../src/canary/pack.ts";
import { createMemoryKv } from "../src/canary/persistence.ts";
import { createTasksStore, executeTaskAction, tasksPack } from "../src/canary/tasks.ts";
import { renderWorkspacePage } from "../src/canary/view.ts";
import { openDb } from "../src/db.ts";

const home = (): View[] => [
  { command: "now", title: "Now", summary: "Now", layout: "overview", sections: [] },
  { command: "today", title: "Today", summary: "Today", layout: "overview", sections: [] },
];

test("GitHub Issues and PRs attach markdown surface blocks for body and escape hostile markup", () => {
  const snap: GitHubSnapshot = {
    at: 1_700_000_000_000,
    viewerLogin: "alice",
    repos: [
      {
        repo: "owner/app",
        state: "ok",
        truncated: false,
        error: null,
        fetchedAt: 1_700_000_000_000,
        issues: [
          {
            repo: "owner/app",
            number: 7,
            title: "With body",
            author: "alice",
            url: "https://github.com/owner/app/issues/7",
            labels: ["bug"],
            body: "## Steps\n- Open page\n- `<script>alert(1)</script>`",
            updatedAt: "2026-12-27T10:00:00Z",
          },
          {
            repo: "owner/app",
            number: 8,
            title: "No body",
            author: "bob",
            url: "https://github.com/owner/app/issues/8",
            labels: [],
            updatedAt: "2026-12-27T10:00:00Z",
          },
        ],
        pulls: [
          {
            repo: "owner/app",
            number: 12,
            title: "PR with summary",
            author: "alice",
            url: "https://github.com/owner/app/pull/12",
            branch: "feat",
            baseBranch: "main",
            headSha: "a".repeat(40),
            draft: false,
            reviewRequested: false,
            checks: "passing",
            body: "Summary line\n\n```ts\nconst x = 1;\n```",
            updatedAt: "2026-12-27T10:00:00Z",
          },
        ],
      },
    ],
  };

  const views = workspace("MD", githubPacks(snap), home);
  const issueWithBody = views.get("packs issues show 7")!;
  assert.ok(issueWithBody.blocks?.some((b) => b.kind === "surface" && b.mount === "markdown"));
  const issueNoBody = views.get("packs issues show 8")!;
  assert.ok(!issueNoBody.blocks?.some((b) => b.kind === "surface"));

  const prView = views.get("packs prs show 12")!;
  assert.ok(prView.blocks?.some((b) => b.kind === "surface" && b.mount === "markdown"));

  const html = String(renderWorkspacePage(views, issueWithBody, false));
  assert.match(html, /data-surface-mount="markdown"/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /\sstyle="/i);
});

test("Tasks render markdown notes surface, tone badge, and validate notes/due on creation", async () => {
  const db = openDb({ path: ":memory:" });
  const store = createTasksStore(db.DB, { kv: createMemoryKv() });
  await store.migrate();

  const badDue = await executeTaskAction(
    { command: "packs tasks", actionId: "create", op: "tasks.create", version: "list", fields: { title: "Bad", due: "tomorrow" } },
    { store, viewer: "", owners: "owner" },
  );
  assert.equal(badDue.ok, false);
  assert.match(badDue.message, /YYYY-MM-DD/);

  const ok = await executeTaskAction(
    {
      command: "packs tasks",
      actionId: "create",
      op: "tasks.create",
      version: "list",
      fields: { title: "Write spec", kind: "adr", priority: "high", due: "2027-01-15", notes: "## Context\n- Decide storage" },
    },
    { store, viewer: "", owners: "owner" },
  );
  assert.equal(ok.ok, true);

  const data = await store.list("");
  const pack = tasksPack({ ...data, viewer: "", blockedIds: new Set([data.tasks[0]!.id]) });
  assert.deepEqual(pack.badge, { text: "1", tone: "bad" });

  const views = workspace("T", [pack], home);
  const detail = views.get("packs tasks show ADR-1")!;
  assert.ok(detail.blocks?.some((b) => b.kind === "surface" && b.mount === "markdown" && b.fallback.includes("## Context")));
});

test("markdown surface client renderer parses cleanly and uses zero innerHTML", () => {
  assert.doesNotThrow(() => new Function(navigation));
  assert.doesNotMatch(navigation, /\.innerHTML\b/);
  assert.match(navigation, /function renderMarkdownSurface\(/);
  assert.match(navigation, /surfaceRenderers\.set\("markdown"/);
});
