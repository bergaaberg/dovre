/** A page a pack draws itself: its files, what it asks for, and the browser's part, run against the real app. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { type AppDefinition, definePack, source } from "../src/canary/contract.ts";
import { liveScript } from "../src/canary/live-client.ts";
import { createLocalWorkspace } from "../src/canary/local.ts";
import { CALL_MAX_BYTES, appsScript, cssCloses } from "../src/canary/pack-app.ts";
import { createPackRuntime } from "../src/canary/pack-runtime.ts";
import type { CommandEngine } from "../src/canary/resolve.ts";
import { CANARY_STYLE } from "../src/ui/style.ts";

const ORIGIN = "http://127.0.0.1:4999";
const engine = ((_routes: string[], q: string) => q) as unknown as CommandEngine;
const SCRIPT = `export default async function ({ root, call }) { root.textContent = await call("echo", "</script><b>hi"); }`;

function app(over: Partial<AppDefinition> = {}): AppDefinition {
  return {
    script: SCRIPT,
    styles: "p { color: var(--cx-ink); }",
    calls: {
      echo: { about: "Says it again.", run: async (_ctx, input) => input },
      count: { about: "Counts.", async *run() { yield 1; yield 2; yield 3; } },
      nothing: { about: "Says nothing.", run: () => undefined },
      boom: { about: "Fails.", async *run() { yield "first"; throw new Error("a secret reason"); } },
      save: { about: "Saves.", writes: true, run: async (_ctx, input) => { if (input === "bad") throw new Error("no"); return "saved a private thing"; } },
    },
    ...over,
  };
}
const draw = (a: unknown, id = "draw") => definePack({
  id, name: "Draw", icon: "pen", about: "Draws its own page.",
  app: a as AppDefinition,
  sources: { n: source({ load: async () => 1 }) },
  show: ({ ui }) => ({ summary: "Here", page: { blocks: [ui.facts("Before", [{ label: "A", value: "B" }])] } }),
});

async function start(t: TestContext, packs = [draw(app())]) {
  const codeDir = mkdtempSync(join(tmpdir(), "dovre-app-"));
  t.after(() => rmSync(codeDir, { recursive: true, force: true }));
  const lines: string[] = [];
  const local = await createLocalWorkspace({ packs, owners: "ACME", codeDir, token: "secret", port: 4999, engine, log: (l) => lines.push(l) });
  const cookie = "dovre_canary=secret";
  const get = (path: string, headers: Record<string, string> = { cookie }) => local.fetch(new Request(ORIGIN + path, { headers }));
  const post = (path: string, body: string, headers: Record<string, string> = {}, more: RequestInit = {}) =>
    local.fetch(new Request(ORIGIN + path, { method: "POST", body, headers: { cookie, origin: ORIGIN, "content-type": "application/json", ...headers }, ...more }));
  const actions = async () => (await local.db.prepare("SELECT kind, ok, error FROM actions ORDER BY id").all()).results as { kind: string; ok: number; error: string | null }[];
  return { ...local, get, post, actions, lines, codeDir };
}

test("its page has the script and the styles as files of Dovre's own, and nobody else gets them", async (t) => {
  const d = await start(t);
  const res = await d.get("/?q=packs+draw");
  const page = await res.text();
  const script = /<div class="cx-app" data-app="draw" data-script="(\/apps\/draw\/[0-9a-f]{16}\.js)">/.exec(page)![1]!;
  const styles = /<link rel="stylesheet" href="(\/apps\/draw\/[0-9a-f]{16}\.css)">/.exec(page)![1]!;
  assert.match(page, /Before/, "its blocks are still there");
  assert.match(res.headers.get("content-security-policy")!, /script-src 'self';/);
  const js = await d.get(script);
  assert.match(js.headers.get("content-type")!, /^text\/javascript/);
  assert.equal(await js.text(), SCRIPT);
  assert.match(await (await d.get(styles)).text(), /^@scope \(\.cx-app\[data-app="draw"\] > \[data-app-root\]\) \{\np \{/);

  assert.equal((await d.get(script, {})).status, 404, "not without the cookie");
  for (const path of ["/apps/draw/nope.js", "/apps/draw", "/apps/tasks/x.js", "/apps/draw/constructor"]) assert.equal((await d.get(path)).status, 404, path);
  for (const q of ["packs+draw&mode=terminal", "packs+tasks+list+--sort+due", "now"]) assert.doesNotMatch(await (await d.get(`/?q=${q}`)).text(), /class="cx-app"/, q);
});

test("a call answers with each value as it comes, and what's thrown stays in the log", async (t) => {
  const d = await start(t);
  const ask = async (name: string, input: unknown = null) => (await (await d.post(`/call/draw/${name}`, JSON.stringify(input))).text()).trim().split("\n").map((l) => JSON.parse(l) as unknown);
  assert.deepEqual(await ask("echo", { a: "<b>\n" }), [{ value: { a: "<b>\n" } }, { done: true }]);
  assert.deepEqual(await ask("count"), [{ value: 1 }, { value: 2 }, { value: 3 }, { done: true }]);
  assert.deepEqual(await ask("nothing"), [{}, { done: true }]);
  assert.deepEqual(await ask("boom"), [{ value: "first" }, { error: "Something went wrong. Dovre's log says why." }]);
  assert.ok(d.lines.some((l) => l.includes(`the call "boom" failed: a secret reason`)));
  assert.deepEqual(await d.actions(), [], "reads aren't logged");

  await ask("save", "a private thing");
  await ask("save", "bad");
  const logged = await d.actions();
  assert.deepEqual(logged.map((a) => [a.kind, Boolean(a.ok)]), [["draw.save", true], ["draw.save", false]]);
  assert.doesNotMatch(JSON.stringify(logged), /private/);
});

test("only Dovre's own page can call, with JSON of a reasonable size", async (t) => {
  const d = await start(t);
  const status = async (path: string, body: string, headers?: Record<string, string>) => (await d.post(path, body, headers)).status;
  assert.equal(await status("/call/draw/echo", "1"), 200);
  assert.equal(await status("/call/draw/echo", "1", { cookie: "" }), 404);
  assert.equal(await status("/call/draw/echo", "1", { origin: "https://evil.example" }), 403);
  assert.equal(await status("/call/draw/echo", "1", { "sec-fetch-site": "cross-site" }), 404);
  assert.equal(await status("/call/draw/echo", "1", { "content-type": "text/plain" }), 415);
  assert.equal(await status("/call/draw/echo", "{"), 400);
  assert.equal(await status("/call/draw/echo", ""), 400);
  assert.equal(await status("/call/draw/echo", `"${"x".repeat(CALL_MAX_BYTES)}"`), 413);
  for (const path of ["/call/draw/nope", "/call/draw/constructor", "/call/tasks/echo", "/call/draw", "/call/draw/echo/more"]) assert.equal(await status(path, "1"), 404, path);
  assert.equal((await d.get("/call/draw/echo")).status, 404);
});

test("a page that's left stops what it asked for", async (t) => {
  let stopped = 0;
  let cleaned = false;
  const d = await start(t, [draw(app({ calls: {
    wait: { about: "Waits.", writes: true, async *run(_ctx, _input, { signal }) {
      try {
        yield "started";
        await new Promise((_, no) => signal.addEventListener("abort", () => { stopped++; no(signal.reason); }));
      } finally { cleaned = true; }
    } },
  } }))]);
  const reader = (await d.post("/call/draw/wait", "1")).body!.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /started/);
  const next = reader.read();
  await new Promise((r) => setTimeout(r, 10));
  await reader.cancel();
  await next;
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual([stopped, cleaned], [1, true]);
  assert.ok(!d.lines.some((l) => l.includes("failed")), "leaving is no failure");
  assert.deepEqual((await d.actions()).map((a) => [a.kind, Boolean(a.ok), a.error]), [["draw.wait", false, "The page was left before it was done. It may have gone through."]]);
});

test("an app that isn't right stops its pack, and a Dovre that runs none shows the blocks", async (t) => {
  for (const [a, why] of [
    [app({ styles: "p { color: red; }}\n.cx-frame aside { display: none; }\n.x {" }), /styles with a bracket/],
    [app({ script: " " }), /has no script/],
    [app({ styles: 1 as never }), /styles that aren't text/],
    [app({ covers: true as never }), /covers something/],
    [app({ calls: { "a/b": { about: "", run: () => 1 } } }), /can't name a call/],
    [app({ calls: { a: { about: "" } as never } }), /has no run/],
  ] as const) {
    const d = await start(t, [draw(a)]);
    assert.match(d.lines.join(), why);
    assert.doesNotMatch(await (await d.get("/?q=packs+draw")).text(), /class="cx-app"/);
    assert.equal((await d.post("/call/draw/a", "1")).status, 404);
  }
  const plain = await createPackRuntime({ packs: [draw(app())], runtime: "hosted", log: () => {} });
  const [shown] = plain.show({}, { now: 0, taken: [] });
  assert.deepEqual(shown!.app, { note: "The rest of this page only works in a Dovre on your own machine." });
  assert.equal(shown!.page!.blocks.length, 1);
  assert.equal(await plain.call("draw", "echo", new Request(ORIGIN, { method: "POST" }), async () => {}), undefined);
});

test("the browser's part draws in its root, reads values as they come, and ends when the page is left", async (t) => {
  const d = await start(t);
  const g = globalThis as unknown as Record<string, unknown>;
  const real = { document: g.document, fetch: g.fetch, error: console.error };
  t.after(() => { g.document = real.document; g.fetch = real.fetch; console.error = real.error; });
  console.error = () => {};
  const file = (name: string, text: string) => { const f = join(d.codeDir, name); writeFileSync(f, text); return pathToFileURL(f).href; };
  const el = (script: string) => ({ isConnected: true, dataset: { app: "draw", script }, root: { textContent: "" }, querySelector() { return this.root; } });
  g.fetch = (path: string, init: RequestInit) => d.fetch(new Request(ORIGIN + path, { ...init, headers: { ...init.headers, cookie: "dovre_canary=secret", origin: ORIGIN } }));
  const seen: unknown[] = [];
  g.seen = seen;
  const good = el(file("good.mjs", `export default async ({ root, call, signal }) => {
    signal.addEventListener("abort", () => seen.push("left"));
    seen.push(await call("count", null, { onValue: v => seen.push(v) }));
    await call("boom").catch(e => seen.push(e.message));
    await call("nope").catch(e => seen.push(e.message));
    root.textContent = await call("echo", "<b>hi æ");
  }`));
  const bad = el(file("bad.mjs", "export default () => { throw new Error('x'); }"));
  let page = [good, bad];
  g.document = { querySelectorAll: () => page };
  const { syncPackApps } = await import(file("apps.mjs", `const ridge = { app: { animate() {} } };\n${appsScript}\nexport { syncPackApps };`)) as { syncPackApps(): void };
  for (let i = 0; i < 100 && !good.root.textContent; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(good.root.textContent, "<b>hi æ");
  assert.match(bad.root.textContent, /couldn't be drawn/);
  assert.deepEqual([good, bad].map((x) => "failed" in x.dataset), [false, true], "what it covers comes back");
  assert.deepEqual(seen, [1, 2, 3, 3, "Something went wrong. Dovre's log says why.", "Dovre didn't take it. Reload the page and try again."]);
  syncPackApps();
  assert.equal(seen.length, 6, "one that's there already isn't started again");
  good.isConnected = false;
  page = [];
  syncPackApps();
  assert.equal(seen.at(-1), "left");
  assert.match(liveScript, /if \(!keepPackApp\(curMain, nextMain\)\) curMain\.replaceWith/, "a live update leaves it as it is");
});

test("a call that writes has the pack's sources read again before it's done, also when it failed, and a read doesn't", async (t) => {
  let saved = 0;
  let reads = 0;
  const pack = definePack({
    id: "keep", name: "Keep", icon: "pen", about: "Keeps.",
    app: { script: SCRIPT, calls: {
      save: { about: "Saves.", writes: true, run: async () => { saved++; } },
      half: { about: "Saves, then fails.", writes: true, run: async () => { saved++; throw new Error("x"); } },
      odd: { about: "Saves, and answers with what can't be sent.", writes: true, run: async () => { saved++; return 1n; } },
      look: { about: "Reads.", run: () => saved },
    } },
    sources: { n: source({ load: async () => { reads++; return saved; } }) },
    show: ({ sources }) => ({ summary: `Saved ${sources.n.data}` }),
  });
  const d = await start(t, [pack] as never);
  const page = async () => /Saved \d+/.exec(await (await d.get("/?q=packs+keep")).text())?.[0];
  assert.equal(await page(), "Saved 0");
  for (const [i, name] of ["save", "half", "odd"].entries()) {
    await (await d.post(`/call/keep/${name}`, "1")).text();
    assert.equal(await page(), `Saved ${i + 1}`, name);
  }
  const before = reads;
  await (await d.post("/call/keep/look", "1")).text();
  assert.equal(reads, before);
  assert.deepEqual((await d.actions()).map((a) => [a.kind, Boolean(a.ok), a.error]), [
    ["keep.save", true, null],
    ["keep.half", false, "It failed. It may have gone through in part."],
    ["keep.odd", false, "It failed. It may have gone through in part."],
  ]);
});

test("a write that carries on after the page is left is logged as perhaps done, and read once it is", async (t) => {
  let saved = 0;
  let go = () => {};
  const pack = definePack({
    id: "slow", name: "Slow", icon: "pen", about: "Takes its time.",
    app: { script: SCRIPT, calls: { save: { about: "Saves.", writes: true, run: async () => { await new Promise<void>((r) => { go = r; }); saved++; } } } },
    sources: { n: source({ load: async () => saved }) },
    show: ({ sources }) => ({ summary: `Saved ${sources.n.data}` }),
  });
  const d = await start(t, [pack] as never);
  await d.get("/?q=packs+slow");
  const reader = (await d.post("/call/slow/save", "1")).body!.getReader();
  void reader.read();
  await new Promise((r) => setTimeout(r, 10));
  await reader.cancel();
  assert.deepEqual((await d.actions()).map((a) => a.error), ["The page was left before it was done. It may have gone through."]);
  go();
  await new Promise((r) => setTimeout(r, 30));
  assert.match(await (await d.get("/?q=packs+slow")).text(), /Saved 1/);
});

test("one that covers its blocks comes first, with the blocks under it for when it fails and everywhere else", async (t) => {
  const page = async (covers?: "blocks" | "page", q = "") => (await (await start(t, [draw(app({ covers }))])).get(`/?q=packs+draw${q}`)).text();
  const plain = await page();
  assert.ok(plain.indexOf("Before") < plain.indexOf('class="cx-app"'));
  assert.doesNotMatch(plain, /cx-app-blocks/);
  for (const covers of ["blocks", "page"] as const) {
    const html = await page(covers);
    assert.match(html, /data-script="[^"]+" data-covers>/);
    assert.ok(html.indexOf('class="cx-app"') < html.indexOf('class="cx-app-blocks"') && html.indexOf('class="cx-app-blocks"') < html.indexOf("Before"));
    const terminal = await page(covers, "&mode=terminal");
    assert.match(terminal, /Before/);
    assert.doesNotMatch(terminal, /cx-app-blocks/);
  }
  assert.match(CANARY_STYLE, /@media \(scripting: none\) \{ \.cx-app\[data-covers\][^{]*\.cx-app-blocks \{ display: block; \}/, "without scripts the blocks are there");
});

test("Terminal says there's more in Workspace", async (t) => {
  const d = await start(t);
  assert.match(await (await d.get("/?q=packs+draw&mode=terminal")).text(), /The rest of this page is only in Workspace\./);
  assert.doesNotMatch(await (await d.get("/?q=packs+draw")).text(), /only in Workspace/);
});

test("styles have to close what they open, and nothing more", () => {
  for (const css of ["a { b: c }", `a { content: "}" }`, "/* } */ a {}", "a { b: url(x}) }", `a[b="]"] {}`, "\\} a {}", `a { content: "\\"}" }`, "@media (width > 1px) { a {} }"]) assert.ok(cssCloses(css), css);
  for (const css of ["a { b: c }}", "a {", "/* a {}", "a { b: (} )", `a { content: "x\n}" }`, "a { b: url(x", ") a {}"]) assert.ok(!cssCloses(css), css);
});
