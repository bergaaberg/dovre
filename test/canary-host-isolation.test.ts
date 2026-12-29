import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkspaceHost } from "../src/canary/host.ts";
import type { Pack } from "../src/canary/pack.ts";

const base = { repos: ["owner/web"], owners: "owner" };
function pack(id: string): Pack {
  return { id, name: id, icon: "tasks", about: "Example", entries: [] };
}

function metrics(label: string): Pack {
  return {
    ...pack("metrics"),
    page: { blocks: [{ kind: "metrics", items: [{ label, value: "1" }] }] },
    contributions: { packId: "metrics", stale: true, packName: "Example metrics" },
  };
}

test("invalid block text stays out of the workspace and its home projections", async () => {
  const host = await createWorkspaceHost({
    ...base, extraPacks: () => [metrics("<script>alert(1)</script> javascript:alert(1)"), pack("healthy")],
  });
  const views = host.current();
  assert.match(views.get("packs metrics")!.summary, /could not be loaded/);
  assert.equal(views.get("packs healthy")!.title, "healthy");
  assert.ok(views.has("now") && views.has("today"));
  assert.doesNotMatch(JSON.stringify([...views]), /Example metrics|<script>|javascript:/);
});

test("a pack can fail during timer reads and recover while commits keep updating", async (t) => {
  let label = "Fine";
  let n = 0;
  const host = await createWorkspaceHost({
    ...base, refreshMs: 10, extraPacks: () => [metrics(label)],
    loadCommits: async () => ["a".repeat(40), "1766800000", `commit ${++n}`, ""].join("\0"),
  });
  t.after(() => host.stop());
  label = "<b>broken</b>";
  host.start();
  await t.waitFor(() => assert.ok(n >= 3), { timeout: 2000, interval: 10 });
  assert.match(host.current().get("packs metrics")!.summary, /could not be loaded/);
  assert.match(JSON.stringify(host.current().get("packs commits")), new RegExp(`commit ${n}`));
  assert.equal(host.statuses().git.state, "ok");
  assert.equal(host.statuses().git.error, null);
  label = "Recovered";
  await host.refresh("git");
  assert.match(JSON.stringify(host.current().get("packs metrics")), /Recovered/);
});

test("throwing factories and contributions leave other plugins and home views available", async () => {
  const fail = (): never => { throw new Error("private error"); };
  const host = await createWorkspaceHost({
    ...base, extraPacks: fail,
    plugins: [
      { id: "failed", packs: fail },
      { id: "other", packs: () => [
        { ...pack("broken"), contributions: { packId: "broken", get attention(): never { return fail(); } } },
        pack("healthy"),
      ] },
    ],
  });
  const views = host.current();
  for (const id of ["extra", "failed", "broken"]) {
    assert.match(views.get(`packs ${id}`)!.summary, /could not be loaded/);
  }
  assert.ok(views.has("now") && views.has("today") && views.has("packs healthy"));
  assert.doesNotMatch(JSON.stringify([...views]), /private error/);
});

test("duplicate ids, shortcuts and operations cannot overwrite an earlier pack", async () => {
  const operations = [{ id: "unique", command: "unique", title: "Unique", summary: "" }];
  const host = await createWorkspaceHost({
    ...base, extraPacks: () => [
      { ...pack("first"), shortcut: "z", operations },
      { ...pack("first"), name: "Duplicate" },
      { ...pack("second"), shortcut: "z" },
      { ...pack("third"), operations },
      pack("last"),
    ],
  });
  const views = host.current();
  assert.equal(views.get("packs first")!.title, "first");
  assert.equal(views.jumps.get("packs first"), "z");
  assert.equal(views.operations.filter((op) => op.id === "unique").length, 1);
  for (const id of ["unavailable-1", "second", "third"]) {
    assert.match(views.get(`packs ${id}`)!.summary, /could not be loaded/);
  }
  assert.ok(views.has("packs last"));
});

test("healthy packs can still link to each other when another pack fails", async () => {
  const linked = (id: string, target: string): Pack => ({
    ...pack(id),
    page: { blocks: [{ kind: "metrics", items: [{ label: "See also", value: "1", command: "packs " + target }] }] },
  });
  const host = await createWorkspaceHost({
    ...base, extraPacks: () => [linked("one", "two"), linked("two", "one"), metrics("<b>bad</b>")],
  });
  for (const id of ["one", "two"]) assert.equal(host.current().get("packs " + id)!.title, id);
  assert.match(host.current().get("packs metrics")!.summary, /could not be loaded/);
});

test("the server log says why a pack failed, once per reason and again when it comes back", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  let label = "<b>one</b>";
  let down = true;
  const host = await createWorkspaceHost({
    ...base, loadCommits: async () => "", extraPacks: () => [metrics(label), pack("healthy")],
    plugins: [{ id: "source", packs: () => { if (down) throw new Error("no answer"); return []; } }],
  });
  const lines = () => log.mock.calls.map((c) => `${c.arguments[0]} ${(c.arguments[1] as Error).message}`);
  await host.refresh();
  await host.refresh();
  assert.equal(lines().length, 2, lines().join("\n"));
  assert.match(lines()[0], /^Pack source source could not be loaded: no answer$/);
  assert.match(lines()[1], /^Pack metrics could not be loaded: .+/);
  label = "Fine";
  down = false;
  await host.refresh();
  assert.equal(lines().length, 2);
  label = "<b>one</b>";
  await host.refresh();
  assert.equal(lines().length, 3);
  assert.match(lines()[2], /^Pack metrics /);
});
