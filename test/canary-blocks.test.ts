import assert from "node:assert/strict";
import { test } from "node:test";
import { createCanary } from "../src/canary/app.ts";
import {
  BLOCK_LIMITS,
  blocksToSections,
  blocksToText,
  composableFixtures,
  validateActions,
  validateBlocks,
  validateFields,
} from "../src/canary/blocks.ts";
import { inspection } from "../src/canary/model.ts";
import { viewFor, workspace, type CanaryPack, type View } from "../src/canary/pack.ts";

function buildComposable() {
  const { reviewsPack, boardPack } = composableFixtures();
  const legacyPack: CanaryPack = {
    id: "notes",
    name: "Notes",
    icon: "pen",
    layout: "list",
    shortcut: "n",
    about: "Legacy list pack beside composable packs.",
    entries: [
      { id: "N-1", title: "Release checklist", note: "Today", group: "Recent", detail: "Confirm canary checks." },
    ],
  };
  return workspace("Composable demo", [reviewsPack, boardPack, legacyPack], (views): View[] => {
    const firstReview = views.get("packs reviews show web-415")!;
    const firstTask = views.get("packs board show T-201")!;
    return [
      {
        command: "now",
        title: "Right now",
        summary: "Composable fixture overview",
        layout: "overview",
        sections: [{
          title: "Attention",
          rows: [
            { title: firstReview.title, note: firstReview.summary, command: firstReview.command },
            { title: firstTask.title, note: firstTask.summary, command: firstTask.command },
          ],
        }],
      },
      {
        command: "today",
        title: "Today",
        summary: "Today plan",
        layout: "overview",
        sections: [{
          title: "Plan",
          rows: [{ title: firstTask.title, note: firstTask.summary, command: firstTask.command }],
        }],
      },
    ];
  });
}

test("composable review and board fixtures wire cleanly alongside legacy packs", async () => {
  const views = buildComposable();
  const reviews = viewFor(views, "packs reviews")!;
  const board = viewFor(views, "packs board")!;
  const legacy = viewFor(views, "packs notes")!;
  const prDetail = viewFor(views, "packs reviews show web-415")!;
  const taskDetail = viewFor(views, "packs board show T-201")!;

  assert.equal(reviews.blocks?.length, 3);
  assert.deepEqual(reviews.blocks?.map((b) => b.kind), ["metrics", "bar", "table"]);
  assert.equal(board.blocks?.length, 2);
  assert.deepEqual(board.blocks?.map((b) => b.kind), ["metrics", "section"]);
  assert.equal(legacy.blocks, undefined, "legacy pack keeps sections-only representation");

  // Detail views expose validated properties, extra blocks, and 1C actions.
  assert.equal(prDetail.blocks?.[0]?.kind, "properties");
  assert.equal(prDetail.actions?.length, 2);
  assert.equal(taskDetail.blocks?.length, 2);
  assert.equal(taskDetail.actions?.length, 2);

  // JSON round-trip preserves exact structure with no non-serializable values.
  assert.deepEqual(JSON.parse(JSON.stringify(reviews.blocks)), reviews.blocks);
  assert.deepEqual(JSON.parse(JSON.stringify(prDetail.actions)), prDetail.actions);

  // Text & section projections preserve reading order and canonical commands.
  const reviewText = blocksToText(reviews.blocks!).join("\n");
  assert.match(reviewText, /OVERVIEW/);
  assert.match(reviewText, /Open PRs: 3/);
  assert.match(reviewText, /CHECK STATUS/);
  assert.match(reviewText, /Passing: 1 \(33%\)/);
  assert.match(reviewText, /→ packs reviews show web-415/);

  const boardText = blocksToText(board.blocks!).join("\n");
  assert.match(boardText, /ACTIVE SPRINT/);
  assert.match(boardText, /Blocked \(1\)/);
  assert.match(boardText, /→ packs board show T-203/);

  const fallback = blocksToSections(board.blocks!);
  assert.equal(fallback.length, 5);

  // Inspector context works across composable packs.
  const insp = inspection(views, prDetail, "now");
  assert.equal(insp?.source.command, "now");
  assert.equal(insp?.commands.length, 2);

  // Served cleanly via createCanary in JSON, Workspace, and Terminal modes.
  const app = createCanary((routes, q) => (views.has(q) ? q : routes.find((r) => r === q)), "tok", views);
  const headers = { cookie: "dovre_canary=tok" };
  const api = await (await app.request("/api/view?q=packs+reviews", { headers })).json() as View;
  assert.equal(api.blocks?.length, 3);
  assert.equal((await app.request("/?q=packs+board&mode=workspace", { headers })).status, 200);
  assert.equal((await app.request("/?q=packs+reviews&mode=terminal", { headers })).status, 200);
});

test("validateBlocks rejects hostile markup, styles, schemes, and malformed structures", () => {
  const badTexts = [
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    "bad style=color:red",
    "javascript:alert(1)",
    "data:text/html,hi",
    "line\nbreak",
    "rtl\u202eoverride",
  ];
  for (const text of badTexts) {
    assert.throws(() => validateBlocks([{ kind: "metrics", items: [{ label: text, value: "1" }] }]), text);
    assert.throws(() => validateFields([{ label: "Field", value: text }]), text);
  }

  // Nested section rejected.
  assert.throws(() => validateBlocks([
    { kind: "section", title: "Outer", blocks: [{ kind: "section", title: "Inner", blocks: [] }] },
  ]), /Nested section/);

  // Negative / NaN bar segment rejected.
  assert.throws(() => validateBlocks([{ kind: "bar", segments: [{ label: "Bad", value: -1 }] }]));
  assert.throws(() => validateBlocks([{ kind: "bar", segments: [{ label: "Bad", value: Number.NaN }] }]));

  // Unknown table cell key & duplicate row ID rejected.
  assert.throws(() => validateBlocks([{
    kind: "table",
    columns: [{ key: "title", label: "Title" }],
    rows: [{ id: "r1", cells: { extra: "nope" } }],
  }]), /Unknown table cell key/);
  assert.throws(() => validateBlocks([{
    kind: "table",
    columns: [{ key: "title", label: "Title" }],
    rows: [
      { id: "dup", cells: { title: "A" } },
      { id: "dup", cells: { title: "B" } },
    ],
  }]), /Duplicate row id/);

  // Unknown command reference rejected.
  assert.throws(() => validateBlocks(
    [{ kind: "metrics", items: [{ label: "Broken", value: "1", command: "packs missing" }] }],
    { isValidCommand: () => false },
  ), /Unknown command reference/);

  // Oversized text & block count rejected.
  assert.throws(() => validateFields([{ label: "x".repeat(BLOCK_LIMITS.maxLabel + 1), value: "1" }]));
  assert.throws(() => validateBlocks(Array.from({ length: BLOCK_LIMITS.maxBlocks + 1 }, () => ({ kind: "metrics", items: [] }))));
});

test("validateActions enforces typed options, unique ids, and safe prompts", () => {
  assert.throws(() => validateActions([
    { id: "a", op: "x.y", label: "A", question: "Run?", writeKind: "x.y", version: "1", fields: [{ name: "pick", label: "Pick", kind: "select" }] },
  ]), /non-empty options/);

  assert.throws(() => validateActions([
    {
      id: "a", op: "x.y", label: "A", question: "Run?", writeKind: "x.y", version: "1",
      fields: [{ name: "pick", label: "Pick", kind: "select", defaultValue: "missing", options: [{ value: "ok", label: "OK" }] }],
    },
  ]), /defaultValue/);

  assert.throws(() => validateActions([
    { id: "dup", op: "x.y", label: "A", question: "Run?", writeKind: "x.y", version: "1" },
    { id: "dup", op: "x.z", label: "B", question: "Run?", writeKind: "x.z", version: "1" },
  ]), /Duplicate action id/);

  assert.throws(() => validateActions([
    { id: "a", op: "x.y", label: "A", question: "<b>Run?</b>", writeKind: "x.y", version: "1" },
  ]), /HTML markup/);

  assert.throws(() => validateActions([
    { id: "a", op: "x.y", label: "A", question: "Run?", writeKind: "bad kind!", version: "1" },
  ]), /Invalid writeKind/);
});

test("workspace rejects invalid command references inside pack.page blocks", () => {
  const badPack: CanaryPack = {
    id: "bad",
    name: "Bad",
    icon: "alert",
    about: "Invalid link",
    entries: [],
    page: {
      blocks: [{ kind: "metrics", items: [{ label: "Count", value: "1", command: "packs nonexistent" }] }],
    },
  };
  assert.throws(
    () => workspace("Test", [badPack], () => [
      { command: "now", title: "Now", summary: "", layout: "overview", sections: [] },
      { command: "today", title: "Today", summary: "", layout: "overview", sections: [] },
    ]),
    /Unknown command reference/,
  );
});
