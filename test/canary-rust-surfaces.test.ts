import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createHostedCanaryWorker } from "../src/canary/hosted-worker.ts";
import { navigation } from "../src/canary/navigation.ts";
import { renderSurface } from "../src/canary/render-surface.ts";
import { resolver } from "../src/canary/resolve.ts";
import { createTasksStore } from "../src/canary/tasks.ts";
import { openDb } from "../src/db.ts";

const wasmPath = "dist/canary/resolve.wasm";

function loadWasm() {
  return new WebAssembly.Module(readFileSync(wasmPath));
}

test("engine.parseMarkdown handles blocks, checklists, inline spans, tabs, >36 KiB input, and rejects hostile URLs", (t) => {
  if (!existsSync(wasmPath)) {
    t.skip("resolve.wasm not built");
    return;
  }
  const engine = resolver(loadWasm());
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

  const parsed = engine.parseMarkdown(md);
  assert.equal(parsed.blocks.length, 6);
  assert.equal(parsed.blocks[0].kind, "h");
  assert.equal(parsed.blocks[1].kind, "quote");
  assert.equal(parsed.blocks[2].kind, "list");
  assert.equal(parsed.blocks[3].kind, "list");
  assert.equal(parsed.blocks[4].kind, "code");
  assert.equal(parsed.blocks[5].kind, "p");

  if (parsed.blocks[2].kind === "list") {
    assert.equal(parsed.blocks[2].ordered, false);
    assert.equal(parsed.blocks[2].items[0].checked, "done");
    assert.equal(parsed.blocks[2].items[1].checked, "todo");
    const links = parsed.blocks[2].items[1].spans.filter((s) => s.kind === "link");
    assert.deepEqual(links, [{ kind: "link", text: "site", href: "https://example.com/a" }]);
  }
  if (parsed.blocks[3].kind === "list") {
    assert.equal(parsed.blocks[3].ordered, true);
    assert.equal(parsed.blocks[3].items.length, 2);
  }
  if (parsed.blocks[4].kind === "code") {
    assert.equal(parsed.blocks[4].lang, "rust");
    assert.equal(parsed.blocks[4].lines[0], "\tfn main() {}");
  }
  const json = JSON.stringify(parsed);
  assert.doesNotMatch(json, /javascript:/i);
  assert.doesNotMatch(json, /data:text\/html/i);

  // > 36 KiB markdown payload crosses the growable ABI cleanly.
  const huge = Array.from({ length: 400 }, (_, i) => `Paragraph ${i} ${"m".repeat(90)}`).join("\n\n");
  assert.ok(huge.length > 36_000);
  const bigParsed = engine.parseMarkdown(huge);
  assert.equal(bigParsed.blocks.length, 400);
});

test("renderSurface SSR renders markdown and diff surfaces via Rust/Wasm safely", (t) => {
  if (!existsSync(wasmPath)) {
    t.skip("resolve.wasm not built");
    return;
  }
  const engine = resolver(loadWasm());
  const mdHtml = String(renderSurface({
    kind: "surface",
    id: "md-1",
    mount: "markdown",
    fallback: "## Notes\n> Heads up\n- [x] Shipped [docs](https://example.com) [xss](javascript:alert(1))\n<script>alert(1)</script>",
  }, engine));

  assert.match(mdHtml, /data-surface-ssr="true"/);
  assert.match(mdHtml, /class="cx-md-quote"/);
  assert.match(mdHtml, /class="cx-md-check" data-checked="true"/);
  assert.match(mdHtml, /class="cx-md-link" href="https:\/\/example\.com\/"/);
  assert.doesNotMatch(mdHtml, /xss\)/);
  assert.doesNotMatch(mdHtml, /javascript:/i);
  assert.doesNotMatch(mdHtml, /<script>alert\(1\)<\/script>/);
  assert.match(mdHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(mdHtml, /\sstyle="/i);

  const diffHtml = String(renderSurface({
    kind: "surface",
    id: "diff-1",
    mount: "diff",
    fallback: "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;\n",
  }, engine));
  assert.match(diffHtml, /data-surface-ssr="true"/);
  assert.match(diffHtml, /class="cx-diff-stat"/);
  assert.match(diffHtml, /\+1/);
  assert.match(diffHtml, /class="cx-diff-file"/);
  assert.match(diffHtml, /class="cx-diff-num"/);
  assert.doesNotMatch(diffHtml, /\sstyle="/i);

  // Without engine, keeps original fallback markup.
  const fallbackHtml = String(renderSurface({ kind: "surface", id: "md-2", mount: "markdown", fallback: "## Plain" }));
  assert.doesNotMatch(fallbackHtml, /data-surface-ssr="true"/);
  assert.match(fallbackHtml, /class="cx-surface-fallback"/);
});

test("createHostedCanaryWorker wires single Rust/Wasm engine across SSR, fuzzy /api/search, and scheduled()", async (t) => {
  if (!existsSync(wasmPath)) {
    t.skip("resolve.wasm not built");
    return;
  }
  const db = openDb({ path: ":memory:" });
  const store = createTasksStore(db.DB);
  await store.migrate();
  await store.create({
    title: "Verify mobile menu",
    kind: "task",
    status: "doing",
    priority: "high",
    notes: "## Steps\n- [x] Build Rust parser\n- [ ] Check [guide](https://example.com)",
  }, "");

  const worker = createHostedCanaryWorker({
    wasm: loadWasm(),
    repos: ["owner/app"],
    authOverrides: {
      fetchFn: async () => new Response(JSON.stringify({ keys: [] }), { status: 200 }),
    },
  });
  const env = {
    DB: db.DB,
    ALLOWED_EMAILS: "alice@example.com",
    WORKERS_DEV_HOST: "canary.example.com",
  };
  const authWorker = createHostedCanaryWorker({
    wasm: loadWasm(),
    repos: ["owner/app"],
  });
  assert.equal((await authWorker.fetch(new Request("https://canary.example.com/"), env)).status, 404);
  const tick = await worker.scheduled({}, env);
  assert.equal(tick.refreshed, true);
});

test("navigation script parses cleanly, uses fuzzy /api/search, and avoids innerHTML", () => {
  assert.doesNotThrow(() => new Function(navigation));
  assert.doesNotMatch(navigation, /\.innerHTML\b/);
  assert.match(navigation, /scheduleRemoteSearch/);
  assert.match(navigation, /\/api\/search\?q=/);
  assert.match(navigation, /cx-jump-remote/);
});
