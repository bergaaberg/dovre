import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkspaceApp } from "../src/canary/app.ts";
import {
  BLOCK_LIMITS,
  blocksToSections,
  blocksToText,
  validateBlocks,
  type SurfaceBlock,
} from "../src/canary/blocks.ts";
import { searchWorkspace } from "../src/canary/mcp.ts";
import { navigation } from "../src/canary/navigation.ts";
import { workspace, type Pack, type View } from "../src/canary/pack.ts";
import { renderTerminalBlocks } from "../src/canary/render-terminal.ts";
import { renderWorkspacePage } from "../src/canary/view.ts";

const home = (): View[] => [
  { command: "now", title: "Now", summary: "Now", layout: "overview", sections: [] },
  { command: "today", title: "Today", summary: "Today", layout: "overview", sections: [] },
];

test("validateBlocks accepts valid surface mounts and rejects unsafe inputs", () => {
  for (const mount of ["diff", "terminal", "sql", "markdown"] as const) {
    const valid: SurfaceBlock = {
      kind: "surface",
      id: `surf-${mount}`,
      mount,
      title: `${mount} view`,
      fallback: "line 1 <tag>\n\tline 2 > end",
      props: { wrap: true, tab_size: 2, theme: "auto" },
    };
    assert.equal(validateBlocks([valid]).length, 1);
  }

  assert.throws(
    () => validateBlocks([{ kind: "surface", id: "bad1", mount: "iframe", fallback: "x" }]),
    /Invalid surface mount/,
  );
  assert.throws(
    () => validateBlocks([{ kind: "surface", id: "bad id", mount: "diff", fallback: "x" }]),
    /Invalid id/,
  );
  assert.throws(
    () => validateBlocks([{ kind: "surface", id: "s1", mount: "diff", fallback: "   " }]),
    /Empty surface fallback/,
  );
  assert.throws(
    () => validateBlocks([{ kind: "surface", id: "s1", mount: "diff", fallback: "a".repeat(BLOCK_LIMITS.maxSurfaceFallback + 1) }]),
    /too long/,
  );
  assert.throws(
    () => validateBlocks([{ kind: "surface", id: "s1", mount: "diff", fallback: "bad\x00char" }]),
    /Control character/,
  );
  assert.throws(
    () => validateBlocks([{ kind: "surface", id: "s1", mount: "sql", fallback: "SELECT 1", props: { nested: { a: 1 } } }]),
    /string, number, or boolean/,
  );
  assert.throws(
    () => validateBlocks([{ kind: "surface", id: "s1", mount: "sql", fallback: "SELECT 1", props: { "BadKey!": true } }]),
  );
  assert.throws(
    () => validateBlocks([{ kind: "surface", id: "s1", mount: "markdown", fallback: "# hi", props: { label: "<script>alert(1)</script>" } }]),
    /HTML markup rejected/,
  );
  assert.throws(
    () => validateBlocks([{ kind: "surface", id: "s1", mount: "markdown", fallback: "# hi", props: { label: "javascript:alert(1)" } }]),
    /Unsafe URL scheme/,
  );
  assert.throws(
    () => validateBlocks([{ kind: "surface", id: "s1", mount: "markdown", fallback: "# hi", props: { label: "style=color:red" } }]),
    /Inline style rejected/,
  );
});

test("surface block renders escaped HTML, deterministic CLI/terminal/JSON fallbacks, and is searchable", async () => {
  const diffFallback = [
    "@@ -1,2 +1,2 @@",
    "-const oldVal = '<script>alert(1)</script>';",
    "+const newVal = 'safe-token-diff';",
  ].join("\n");
  const pack: Pack = {
    id: "review",
    name: "Review",
    icon: "code",
    about: "Code review diff surface",
    entries: [],
    page: {
      blocks: [{
        kind: "surface",
        id: "pr-diff",
        mount: "diff",
        title: "Patch",
        fallback: diffFallback,
        props: { context: 3, unified: true },
      }],
    },
  };
  const views = workspace("Surface", [pack], home);
  const view = views.get("packs review")!;

  const wsHtml = String(renderWorkspacePage(views, view, false));
  assert.match(wsHtml, /class="cx-surface"/);
  assert.match(wsHtml, /data-surface-mount="diff"/);
  assert.match(wsHtml, /data-surface-id="pr-diff"/);
  assert.match(wsHtml, /data-surface-props="\{&quot;context&quot;:3,&quot;unified&quot;:true\}"/);
  assert.match(wsHtml, /<pre class="cx-surface-fallback">/);
  assert.doesNotMatch(wsHtml, /<script>alert\(1\)<\/script>/);
  assert.match(wsHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(wsHtml, /\sstyle="/i);

  const termHtml = String(renderTerminalBlocks(view.blocks!, (c) => `/?q=${c}`, "packs review"));
  assert.match(termHtml, /class="cx-surface-fallback"/);
  assert.match(termHtml, /safe-token-diff/);
  assert.doesNotMatch(termHtml, /<script>alert\(1\)<\/script>/);

  const text = blocksToText(view.blocks!).join("\n");
  assert.match(text, /PATCH \[diff\]/);
  assert.match(text, /safe-token-diff/);
  assert.equal(blocksToSections(view.blocks!)[0]!.rows[0]!.note, "diff");

  const hits = searchWorkspace(views, "safe-token-diff");
  assert.ok(hits.some((h) => h.command === "packs review"));

  const app = createWorkspaceApp((_, q) => q, "tok", views);
  const json = (await (await app.request("http://localhost/api/view?q=packs+review", {
    headers: { cookie: "dovre_canary=tok" },
  })).json()) as View;
  assert.equal(json.blocks![0]!.kind, "surface");
  if (json.blocks![0]!.kind === "surface") {
    assert.equal(json.blocks![0]!.fallback, diffFallback);
  }
});

test("surface client script parses cleanly, uses no innerHTML, and hooks partial swaps", () => {
  assert.doesNotThrow(() => new Function(navigation));
  assert.doesNotMatch(navigation, /\.innerHTML\b/);
  assert.match(navigation, /window\.__canarySurfaces/);
  assert.match(navigation, /function mountCanarySurfaces\(/);
  assert.match(navigation, /curMain\.replaceWith\(nextMain\);\s*mountCanarySurfaces\(document\);/);
});
