/**
 * PR review rule and architecture doc attachment (#598, PACK_API 2.13): path validation/dedup,
 * missing file resilience, per-doc & total budget bounds, and combined MAX_CONTEXT reservation.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanDocPaths,
  loadContext,
  loadReviewDocs,
  MAX_CONTEXT,
  MAX_DOC_CONTEXT,
  MAX_DOC_FILE,
  MAX_DOC_FILES,
  shownDocs,
} from "../src/reviews/context.ts";

const fakeGhe = (files: Record<string, string>) => ({
  rest: async <T>(path: string): Promise<T> => {
    const m = /^\/repos\/[^/]+\/[^/]+\/contents\/(.+)\?ref=(.+)$/.exec(path);
    const key = m ? `${decodeURIComponent(m[1]!)}@${decodeURIComponent(m[2]!)}` : "";
    const text = files[key];
    if (text === undefined) throw new Error(`404 ${key}`);
    return { type: "file", encoding: "base64", size: text.length, content: btoa(text) } as T;
  },
});

test("cleanDocPaths: normalizes ./, deduplicates, rejects traversal/absolute/binary paths, and caps count", () => {
  const got = cleanDocPaths([
    {
      paths: [
        "./AGENTS.md",
        "docs/ARCHITECTURE.md",
        "AGENTS.md",
        "../secret.txt",
        "/etc/passwd",
        "node_modules/x/README.md",
        "pnpm-lock.yaml",
        "a/b\x00c.md",
        "docs/DESIGN.md",
        "docs/1.md",
        "docs/2.md",
        "docs/3.md",
        "docs/4.md",
      ],
      notes: ["Tier: active\n", "  Matched components: web  ", "Tier: active"],
    },
    undefined,
  ]);
  assert.deepEqual(got.paths, ["AGENTS.md", "docs/ARCHITECTURE.md", "docs/DESIGN.md", "docs/1.md", "docs/2.md", "docs/3.md"]);
  assert.equal(got.paths.length, MAX_DOC_FILES);
  assert.deepEqual(got.notes, ["Tier: active", "Matched components: web"]);
});

test("loadReviewDocs: loads docs at sha, skips missing files, truncates large files, and stays within MAX_DOC_CONTEXT", async () => {
  const longDoc = Array.from({ length: 500 }, (_, i) => `rule line ${i}: keep strict boundaries`).join("\n");
  const ghe = fakeGhe({
    "AGENTS.md@sha1": "# Agent Rules\nAlways test.\n",
    "ARCHITECTURE.md@sha1": longDoc,
    "DESIGN.md@sha1": "Design doc ".repeat(1500),
    "EXTRA.md@sha1": "Extra ".repeat(1500),
  });
  const docs = await loadReviewDocs(ghe, "acme/web", "sha1", ["AGENTS.md", "MISSING.md", "ARCHITECTURE.md", "DESIGN.md", "EXTRA.md"]);
  assert.equal(docs[0]!.path, "AGENTS.md");
  assert.equal(docs[0]!.truncated, false);
  assert.ok(!docs.some((d) => d.path === "MISSING.md"), "missing file does not fail or appear");
  const arch = docs.find((d) => d.path === "ARCHITECTURE.md")!;
  assert.ok(arch.truncated);
  assert.ok(arch.text.length <= MAX_DOC_FILE);
  const total = docs.reduce((n, d) => n + d.text.length, 0);
  assert.ok(total <= MAX_DOC_CONTEXT, `total ${total} <= ${MAX_DOC_CONTEXT}`);

  const rendered = shownDocs(docs, ["Tier: active"]);
  assert.match(rendered, /^- Tier: active\n\n--- AGENTS\.md/);
  assert.match(rendered, /--- ARCHITECTURE\.md \(truncated\)/);
});

test("loadContext respects remaining budget when combined with attached docs", async () => {
  const bigCode = Array.from({ length: 250 }, (_, i) => `export const line${i} = "${"x".repeat(40)}";`).join("\n");
  const ghe = fakeGhe({
    "AGENTS.md@sha1": "A".repeat(4000),
    "src/a.ts@sha1": bigCode,
    "src/b.ts@sha1": bigCode,
  });
  const docs = await loadReviewDocs(ghe, "acme/web", "sha1", ["AGENTS.md"], MAX_DOC_CONTEXT);
  const docsChars = docs.reduce((n, d) => n + d.text.length, 0);
  const files = await loadContext(
    ghe,
    "acme/web",
    "sha1",
    [
      { path: "src/a.ts", status: "modified", additions: 10, deletions: 0, patch: "@@ -1,1 +1,2 @@\n a\n+b", sha: "1" },
      { path: "src/b.ts", status: "modified", additions: 10, deletions: 0, patch: "@@ -1,1 +1,2 @@\n a\n+b", sha: "2" },
    ],
    Math.max(0, MAX_CONTEXT - docsChars),
  );
  const filesChars = files.reduce((n, f) => n + f.text.length, 0);
  assert.ok(docsChars + filesChars <= MAX_CONTEXT);
});
