import assert from "node:assert/strict";
import { test } from "node:test";
import { motionScript } from "../src/canary/motion.ts";
import { projectHomeViews } from "../src/canary/projections.ts";
import { renderBlocks } from "../src/canary/render-blocks.ts";

test("motion keys are escaped and attention is distinct from active work", () => {
  const id = 'p"><script>alert(1)</script>';
  const { now, needs } = projectHomeViews([{
    packId: "reviews",
    attention: [
      { id, title: "Review", kind: "review_requested", timestamp: 1 },
      { id: "running", title: "Running", kind: "active_work", timestamp: 1 },
    ],
  }], { now: 1, timeZone: "UTC" });
  for (const view of [now, needs]) {
    const html = String(renderBlocks(view.blocks!, () => "/", view.command));
    assert.equal(html.match(/data-cue="request"/g)?.length, 1);
    assert.ok(html.includes("data-record="));
    assert.doesNotMatch(html, /<script>/);
  }
  const html = String(renderBlocks([
    { kind: "stream", id: "s", entries: [{ id, role: "assistant", text: id }] },
    { kind: "table", columns: [{ key: "checks", label: "CI" }],
      rows: [{ id, cells: { checks: "passing" }, tones: { checks: "ok" } }] },
  ], () => "/", "packs prs"));
  assert.match(html, /data-turn="p&quot;/);
  assert.match(html, /data-cue="stage"/);
  assert.doesNotMatch(html, /<script>| style="/);
});

// Exercise the actual shipped browser script with just the DOM operations used by each cue.
function client(reduced = false) {
  const marks: string[] = [];
  const nodes: Record<string, unknown[]> = {};
  const feedback = { append: (el: { dataset: { ridge: string } }) => marks.push(el.dataset.ridge) };
  const events = { addEventListener() {} };
  const doc = {
    ...events,
    querySelectorAll: (key: string) => nodes[key] ?? [],
    querySelector: (key: string) => key.includes("cx-rex") ? feedback : null,
    createTextNode: (text: string) => ({ textContent: text }),
    createElement: () => ({
      dataset: {}, setAttribute() {}, getContext: () => ({}), animate: () => ({}),
    }),
  };
  const create = new Function("document", "window", "matchMedia", "getComputedStyle", "requestAnimationFrame",
    motionScript + "\nreturn ridge;");
  const ridge = create(doc, events, () => ({ ...events, matches: reduced }), () => ({}), () => 1);
  return { ridge, nodes, marks };
}

test("a pack's page gets the same tools: the text comes first, a drawing that throws ends, and reduced motion keeps still", () => {
  const el = () => { const kids: unknown[] = []; return { textContent: "a", kids, append: (k: unknown) => kids.push(k), animate: () => ({}) }; };
  const still = client(true).ridge.app;
  const one = el();
  still.count(one, "b");
  assert.deepEqual([one.textContent, still.paint(one, "x", 100, () => {}), still.animate(one, [])], ["b", undefined, undefined]);
  assert.deepEqual(one.kids, []);
  const two = el();
  const { app } = client().ridge;
  app.count(two, "b");
  assert.equal(two.textContent, "b");
  assert.equal(typeof app.paint(two, "x", Infinity, () => { throw new Error("no"); }).cancel, "function");
  assert.equal(typeof app.animate(two, [{ opacity: 0 }]), "object");
});

test("Ink animates only appended text, preserves whitespace and ignores rerenders and edits", () => {
  const { ridge, nodes } = client();
  const pieces: { textContent: string }[] = [];
  const pre = {
    textContent: "Already read.",
    replaceChildren: (node: { textContent: string }) => pieces.splice(0, pieces.length, node),
    append: (node: { textContent: string }) => pieces.push(node),
  };
  nodes[".cx-stream-entry[data-turn]"] = [{
    dataset: { turn: "a", role: "assistant" },
    closest: () => ({ dataset: { streamId: "stream" } }), querySelector: () => pre,
  }];
  const before = ridge.snapshot();
  ridge.update(before);
  pre.textContent = "A correction";
  ridge.update(before);
  assert.equal(pieces.length, 0);
  pre.textContent = "Already read.\n  <b>word</b>  end ";
  ridge.update(before);
  assert.equal(pieces[0].textContent, "Already read.");
  assert.equal(pieces.map(p => p.textContent).join(""), pre.textContent);
});

test("Beacon fires once on a new request, not on an identical swap", () => {
  const { ridge, nodes } = client();
  const before = ridge.snapshot();
  let rings = 0;
  const row = { dataset: { record: "a" }, animate: () => { rings++; return {}; } };
  nodes[".cx-badge[data-cue]"] = [{ dataset: { cue: "request" }, closest: () => row, textContent: "Review" }];
  ridge.update(before);
  ridge.update(ridge.snapshot());
  assert.equal(rings, 1);
});

test("Summit needs a successful task completion redirect and respects reduced motion", () => {
  for (const reduce of [false, true]) {
    const { ridge, marks } = client(reduce);
    const before = ridge.snapshot();
    const done = new URLSearchParams("op=tasks.set_status&actionId=done");
    const ok = { ok: true, redirected: true, url: "https://example.test/?act=ok" };
    ridge.update(before);
    ridge.update(before, done, { ...ok, redirected: false });
    ridge.update(before, done, { ...ok, url: "https://example.test/?act=err" });
    ridge.update(before, new URLSearchParams("op=tasks.set_status&actionId=start"), ok);
    assert.equal(marks.length, 0);
    ridge.update(before, done, ok);
    assert.deepEqual(marks, reduce ? [] : ["summit"]);
  }
});
