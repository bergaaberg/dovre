import assert from "node:assert/strict";
import { test } from "node:test";
import { createHostedActionHandler } from "../src/canary/hosted-actions.ts";
import { createInstancePacks, type InstancePack, type InstancePackFactory } from "../src/canary/instance.ts";
import type { ActionDescriptor } from "../src/canary/blocks.ts";
import { type Pack, type View, workspace } from "../src/canary/pack.ts";
import { renderWorkspacePage } from "../src/canary/view.ts";

const ctx = { env: {}, now: () => 1 };
const pack = (id: string, more: Partial<Pack> = {}): Pack => ({ id, name: id, icon: "chart", about: id, entries: [], ...more });
const make = (id: string, more: Partial<InstancePack> = {}): InstancePackFactory => () => ({ id, pack: () => pack(id), ...more });

test("a pack that can't read, hangs or can't be built leaves the others standing", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  let read = 0;
  const packs = createInstancePacks([
    make("throws", { refresh: async () => { throw new Error("down"); } }),
    make("hangs", { refresh: () => new Promise(() => {}) }),
    make("odd", { pack: () => { throw new Error("SECRET"); } }),
    make("other-name", { pack: () => pack("tasks") }),
    make("good", { refresh: async () => { read++; }, pack: () => pack("good", { contributions: { packId: "good" } }) }),
  ], ctx, { refreshMs: 20 });
  await packs.refresh();
  assert.equal(read, 1);
  const built = packs.packs();
  assert.deepEqual(built.map((p) => p.id), ["throws", "hangs", "odd", "other-name", "good"]);
  assert.equal(built[2]!.summary, "Unavailable");
  assert.equal(built[3]!.summary, "Unavailable");
  assert.doesNotMatch(JSON.stringify(built), /SECRET/);
  // One that couldn't be built is unread, so what it flagged before still stands.
  assert.deepEqual(packs.contributions().map((c) => [c.packId, c.stale]), [["odd", true], ["other-name", true], ["good", undefined]]);
  assert.ok(logged.mock.callCount() >= 4);
});

test("two packs can't share a name, and none can take core's actions", () => {
  assert.throws(() => createInstancePacks([make("a"), make("a")], ctx), /Two instance packs/);
  for (const id of ["tasks", "deploys", "db", "system", "signals", "Shop", "a.b", ""]) assert.throws(() => createInstancePacks([make(id)], ctx), /can't be called/, id);
});

test("an action goes to the pack it's named after, and everything is read again only when it worked", async () => {
  const done: string[] = [];
  let refreshed = 0;
  const act = (id: string, ok: boolean) => async (input: { op: string }) => { done.push(`${id}: ${input.op}`); return { ok, message: id }; };
  const packs = createInstancePacks([make("shop", { act: act("shop", true) }), make("shop-two", { act: act("shop-two", false) }), make("quiet")], ctx);
  const handle = createHostedActionHandler({ owners: "o", instance: packs.handlerFor, onMutate: async () => { refreshed++; } });
  const run = (op: string) => handle({ command: "x", actionId: "a", op, version: "1", fields: {} }, {} as ActionDescriptor, {} as View);
  assert.equal((await run("shop.open")).ok, true);
  assert.equal(refreshed, 1);
  assert.equal((await run("shop-two.open")).ok, false);
  assert.equal(refreshed, 1);
  assert.deepEqual(done, ["shop: shop.open", "shop-two: shop-two.open"]);
  for (const op of ["quiet.open", "shopping.open", "constructor.x"]) assert.match((await run(op)).message, /Unsupported action/);
});

test("a record a pack finds by itself, with no sections, still has a page", () => {
  const home = (): View[] => ["now", "today"].map((command) => ({ command, title: command, summary: "", layout: "overview", sections: [] }));
  const views = workspace("Test", [pack("shop")], home);
  const found: View = { command: "packs shop find ada", title: "Ada", summary: "Found", layout: "detail", pack: "shop", sections: [], blocks: [] };
  assert.match(String(renderWorkspacePage(views, found, false)), /<h1[^>]*>Ada<\/h1>/);
});
