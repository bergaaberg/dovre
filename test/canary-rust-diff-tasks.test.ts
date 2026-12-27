import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createGitHubProvider, githubPacks } from "../src/canary/github.ts";
import { workspace, type View } from "../src/canary/pack.ts";
import { createMemoryKv } from "../src/canary/persistence.ts";
import { createDiffEngine, diffPlugin, composePlugins } from "../src/canary/plugins.ts";
import { renderSurface } from "../src/canary/render-surface.ts";
import { createTasksEngine, createTasksStore, tasksPack } from "../src/canary/tasks.ts";
import { openDb } from "../src/db.ts";

const diffWasmPath = "dist/canary/diff.wasm";
const tasksWasmPath = "dist/canary/tasks.wasm";
const SHA_A = "a".repeat(40);
const home = (): View[] => [
  { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
  { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
];

function loadDiff() {
  const mod = new WebAssembly.Module(readFileSync(diffWasmPath));
  return { diffEngine: createDiffEngine(mod), surfaces: composePlugins([diffPlugin(mod)]).surfaces };
}

test("word-level diff marks handle UTF-16 emoji offsets, word snapping, and XSS escaping in SSR", (t) => {
  if (!existsSync(diffWasmPath)) {
    t.skip("diff.wasm not built");
    return;
  }
  const { diffEngine, surfaces } = loadDiff();
  const raw = [
    "diff --git a/src/ui.ts b/src/ui.ts",
    "--- a/src/ui.ts",
    "+++ b/src/ui.ts",
    "@@ -1,2 +1,2 @@",
    '-const msg = "🚀 <script>old_name";',
    '+const msg = "🚀 <script>new_name";',
    "-completely replaced line",
    "+x",
  ].join("\n");
  const parsed = diffEngine.parseDiff(raw);
  const delLine = parsed.lines.find((l) => l.kind === "del" && l.oldLine === 1)!;
  const addLine = parsed.lines.find((l) => l.kind === "add" && l.newLine === 1)!;
  assert.equal(delLine.text.slice(delLine.markStart, delLine.markEnd), "old_name");
  assert.equal(addLine.text.slice(addLine.markStart, addLine.markEnd), "new_name");
  const fullDel = parsed.lines.find((l) => l.kind === "del" && l.oldLine === 2)!;
  assert.equal(fullDel.markStart, undefined);

  const html = String(renderSurface({ kind: "surface", id: "d1", mount: "diff", fallback: raw }, undefined, surfaces));
  assert.match(html, /<mark class="cx-diff-mark">old_name<\/mark>/);
  assert.match(html, /<mark class="cx-diff-mark">new_name<\/mark>/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /\sstyle="/i);
});

test("GitHub provider fetches PR files best-effort and projects Changes + diff surface", async (t) => {
  if (!existsSync(diffWasmPath)) {
    t.skip("diff.wasm not built");
    return;
  }
  const { surfaces } = loadDiff();
  const provider = createGitHubProvider({
    repos: ["owner/app"],
    owners: "owner",
    viewerLogin: "alice",
    github: {
      rest: async (path: string) => {
        if (path.includes("/issues?")) return [] as never;
        if (path.includes("/pulls?")) {
          return [{
            number: 42,
            title: "Add diff view",
            state: "open",
            html_url: "https://github.com/owner/app/pull/42",
            user: { login: "alice" },
            head: { sha: SHA_A, ref: "feat", repo: { full_name: "owner/app" } },
            base: { ref: "main", repo: { full_name: "owner/app" } },
            body: "Implements diff surface.",
            updated_at: "2026-12-27T12:00:00Z",
          }] as never;
        }
        if (path.includes("/check-runs")) return { check_runs: [{ status: "completed", conclusion: "success" }] } as never;
        if (path.includes("/pulls/42/files")) {
          return [{
            filename: "src/app.ts",
            status: "modified",
            additions: 2,
            deletions: 1,
            patch: "@@ -1,2 +1,3 @@\n const a = 1;\n-const b = foo_old;\n+const b = foo_new;\n+const c = 3;",
          }] as never;
        }
        throw new Error(`Unexpected path: ${path}`);
      },
    },
  });

  const snap = await provider.readAll();
  const pr = snap.repos[0].pulls[0];
  assert.equal(pr.filesChanged, 1);
  assert.equal(pr.additions, 2);
  assert.equal(pr.deletions, 1);
  assert.ok(pr.diff?.includes("diff --git a/src/app.ts b/src/app.ts"));

  const views = workspace("GH", githubPacks(snap), home);
  const prView = views.get("packs prs show 42")!;
  const propsBlock = prView.blocks?.find((b) => b.kind === "properties");
  assert.ok(propsBlock && propsBlock.kind === "properties" && propsBlock.fields.some((p) => p.label === "Changes" && p.value === "+2 / -1 · 1 file"));
  const diffBlock = prView.blocks?.find((b) => b.kind === "surface" && b.mount === "diff");
  assert.ok(diffBlock && diffBlock.kind === "surface");
  const ssrDiff = String(renderSurface(diffBlock, undefined, surfaces));
  assert.match(ssrDiff, /data-surface-ssr="true"/);
  assert.match(ssrDiff, /<mark class="cx-diff-mark">foo_new<\/mark>/);

  // Gracefully degrades when /files throws.
  const degraded = createGitHubProvider({
    repos: ["owner/app"],
    owners: "owner",
    github: {
      rest: async (path: string) => {
        if (path.includes("/issues?")) return [] as never;
        if (path.includes("/pulls?")) {
          return [{
            number: 43,
            title: "No files",
            state: "open",
            html_url: "https://github.com/owner/app/pull/43",
            user: { login: "alice" },
            head: { sha: SHA_A, ref: "fix", repo: { full_name: "owner/app" } },
            base: { ref: "main", repo: { full_name: "owner/app" } },
          }] as never;
        }
        if (path.includes("/check-runs")) return { check_runs: [] } as never;
        throw new Error("403 rate limit");
      },
    },
  });
  const dSnap = await degraded.readAll();
  assert.equal(dSnap.repos[0].pulls[0].filesChanged, undefined);
  assert.equal(dSnap.repos[0].pulls[0].diff, undefined);
});

test("standalone tasks.wasm tasksPack matches JS identically across filters, sorts, board, and privacy", async (t) => {
  if (!existsSync(tasksWasmPath)) {
    t.skip("tasks.wasm not built");
    return;
  }
  const tasksEngine = createTasksEngine(new WebAssembly.Module(readFileSync(tasksWasmPath)));
  const db = openDb({ path: ":memory:" });
  const store = createTasksStore(db.DB, { kv: createMemoryKv() });
  await store.migrate();
  const t1 = await store.create({ title: "Public normal", kind: "task", status: "next", priority: "normal", due: "2027-01-20" }, "alice@example.com");
  await store.create({ title: "Public urgent bug", kind: "bug", status: "doing", priority: "urgent", due: "2027-01-05" }, "alice@example.com");
  await store.create({ title: "Bob secret", kind: "task", status: "next", priority: "urgent", private: true }, "bob@example.com");
  await store.create({ title: "Alice private review", kind: "adr", status: "next", priority: "high", private: true }, "alice@example.com");
  await store.create({ title: "Finished", kind: "task", status: "done", priority: "low" }, "alice@example.com");
  const aliceReview = (await store.list("alice@example.com")).tasks.find((x) => x.title === "Alice private review")!;
  await store.upsertRun({ taskId: aliceReview.id, status: "handed-off", repo: "owner/app", agent: "claude", pr: "", startedAt: 1000, updatedAt: 2000 });

  const data = await store.list("alice@example.com");
  const blockedIds = new Set([t1.id]);

  for (const viewer of ["alice@example.com", "bob@example.com"]) {
    const jsPack = tasksPack({ ...data, viewer, blockedIds });
    const rsPack = tasksPack({ ...data, viewer, blockedIds, tasksEngine });
    assert.deepEqual(rsPack.badge, jsPack.badge);
    assert.equal(rsPack.summary, jsPack.summary);
    assert.deepEqual(rsPack.page, jsPack.page);

    for (const cmd of [
      "packs tasks list --sort priority",
      "packs tasks list --sort due --limit 2",
      "packs tasks list --sort stage",
      "packs tasks list --sort updated",
      "packs tasks list --kind bug",
      "packs tasks list --status done",
      "packs tasks board",
      "packs tasks board --stage review",
      "packs tasks board --stage blocked",
    ]) {
      const dummy = { command: cmd, title: "Tasks", summary: "", layout: "list" as const, sections: [] };
      assert.deepEqual(rsPack.resolveView?.(cmd, dummy), jsPack.resolveView?.(cmd, dummy), `mismatch for ${viewer} / ${cmd}`);
    }
  }
});
