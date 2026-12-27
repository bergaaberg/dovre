import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createHostedWorker } from "../src/canary/hosted-worker.ts";
import { navigation } from "../src/canary/navigation.ts";
import { composePlugins, createMarkdownEngine, defaultSurfacePlugins } from "../src/canary/plugins.ts";
import { renderSurface } from "../src/canary/render-surface.ts";
import { resolver } from "../src/canary/resolve.ts";
import { createTasksStore } from "../src/canary/tasks.ts";
import { openDb } from "../src/db.ts";

const resolveWasmPath = "dist/canary/resolve.wasm";
const mdWasmPath = "dist/canary/markdown.wasm";
const diffWasmPath = "dist/canary/diff.wasm";
const loadMod = (p: string) => new WebAssembly.Module(readFileSync(p));

test("markdownPlugin parses blocks, checklists, inline spans, tabs, >36 KiB input, and rejects hostile URLs", (t) => {
  if (!existsSync(mdWasmPath)) {
    t.skip("markdown.wasm not built");
    return;
  }
  const mdEngine = createMarkdownEngine(loadMod(mdWasmPath));
  const md = [
    "# Title",
    "",
    "> Quote **bold** and *italic*",
    "",
    "- [x] Done `wasm`",
    "- [ ] Open [site](https://example.com/a) and [bad](javascript:alert(1)) and [data](data:text/html,x)",
    "",
    "1. First",
    "2. Second",
    "",
    "```rust",
    "\tfn main() {}",
    "```",
    "",
    "Plain line with <script>alert(1)</script>.",
  ].join("\n");

  const parsed = mdEngine.parseMarkdown(md);
  assert.equal(parsed.blocks.length, 6);
  if (parsed.blocks[2].kind === "list") {
    assert.equal(parsed.blocks[2].items[0].checked, "done");
    assert.equal(parsed.blocks[2].items[1].checked, "todo");
    assert.deepEqual(parsed.blocks[2].items[1].spans.filter((s) => s.kind === "link"), [{ kind: "link", text: "site", href: "https://example.com/a" }]);
  }
  if (parsed.blocks[4].kind === "code") assert.equal(parsed.blocks[4].lines[0], "\tfn main() {}");
  assert.doesNotMatch(JSON.stringify(parsed), /javascript:|data:text\/html/i);

  const huge = Array.from({ length: 400 }, (_, i) => `Paragraph ${i} ${"m".repeat(90)}`).join("\n\n");
  assert.ok(huge.length > 36_000);
  assert.equal(mdEngine.parseMarkdown(huge).blocks.length, 400);
});

test("defaultSurfacePlugins SSR renders markdown and diff safely, with clean fallback without plugins", (t) => {
  if (!existsSync(resolveWasmPath) || !existsSync(mdWasmPath) || !existsSync(diffWasmPath)) {
    t.skip("wasm artifacts not built");
    return;
  }
  const engine = resolver(loadMod(resolveWasmPath));
  const { surfaces } = composePlugins(defaultSurfacePlugins({ markdown: loadMod(mdWasmPath), diff: loadMod(diffWasmPath) }));

  const mdHtml = String(renderSurface({
    kind: "surface",
    id: "md-1",
    mount: "markdown",
    fallback: "## Notes\n> Heads up\n- [x] Shipped [docs](https://example.com) [xss](javascript:alert(1))\n<script>alert(1)</script>",
  }, engine, surfaces));
  assert.match(mdHtml, /data-surface-ssr="true"/);
  assert.match(mdHtml, /class="cx-md-quote"/);
  assert.match(mdHtml, /class="cx-md-check" data-checked="true"/);
  assert.match(mdHtml, /class="cx-md-link" href="https:\/\/example\.com\/"/);
  assert.doesNotMatch(mdHtml, /xss\)|javascript:|<script>alert\(1\)<\/script>/i);
  assert.match(mdHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

  const diffHtml = String(renderSurface({
    kind: "surface",
    id: "diff-1",
    mount: "diff",
    fallback: "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;\n",
  }, engine, surfaces));
  assert.match(diffHtml, /data-surface-ssr="true"/);
  assert.match(diffHtml, /class="cx-diff-stat"/);
  assert.match(diffHtml, /class="cx-diff-file"/);

  const fallbackHtml = String(renderSurface({ kind: "surface", id: "md-2", mount: "markdown", fallback: "## Plain" }, engine));
  assert.doesNotMatch(fallbackHtml, /data-surface-ssr="true"/);
  assert.match(fallbackHtml, /class="cx-surface-fallback"/);
});

test("createHostedWorker wires lean microkernel + defaultSurfacePlugins end-to-end", async (t) => {
  if (!existsSync(resolveWasmPath) || !existsSync(mdWasmPath)) {
    t.skip("wasm artifacts not built");
    return;
  }
  const db = openDb({ path: ":memory:" });
  const store = createTasksStore(db.DB);
  await store.migrate();
  await store.create({ title: "Verify mobile menu", kind: "task", status: "doing", priority: "high", notes: "## Steps\n- [x] Done" }, "");

  const worker = createHostedWorker({
    wasm: loadMod(resolveWasmPath),
    plugins: defaultSurfacePlugins({ markdown: loadMod(mdWasmPath) }),
    repos: ["owner/app"],
    authOverrides: { fetchFn: async () => new Response(JSON.stringify({ keys: [] }), { status: 200 }) },
  });
  const env = { DB: db.DB, ALLOWED_EMAILS: "alice@example.com", WORKERS_DEV_HOST: "canary.example.com" };
  assert.equal((await worker.fetch(new Request("https://canary.example.com/"), env)).status, 404);
  assert.equal((await worker.scheduled({}, env)).refreshed, true);
});

test("navigation script parses cleanly, uses fuzzy /api/search, and avoids innerHTML", () => {
  assert.doesNotThrow(() => new Function(navigation));
  assert.doesNotMatch(navigation, /\.innerHTML\b/);
  assert.match(navigation, /scheduleRemoteSearch/);
  assert.match(navigation, /\/api\/search\?q=/);
  assert.match(navigation, /cx-jump-remote/);
});
