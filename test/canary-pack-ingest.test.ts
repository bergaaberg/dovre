/** What apps send in to a pack of 2.0's contract: only with its token, within its limits, and only on this machine. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { definePack, type IngestInput, type PackContext, source } from "../src/canary/contract.ts";
import { startPacks } from "../src/canary/contract-testing.ts";
import { createLocalWorkspace } from "../src/canary/local.ts";
import type { CommandEngine } from "../src/canary/resolve.ts";

/** Keeps what it's sent, and hands the test its context. */
function inbox(id = "inbox") {
  const got: IngestInput[] = [];
  const has = {} as { ctx: PackContext };
  const pack = definePack({
    id, name: "Inbox", icon: "chart", about: "Takes things in.",
    sources: { got: source({ load: async (ctx) => { has.ctx = ctx; return got.length; } }) },
    ingest: {
      maxBytes: 10, perMinute: 3,
      async take(_ctx, input) {
        if (input.path === "boom") throw new Error("a secret reason");
        got.push(input);
        if (input.path === "quiet") return { status: 204 };
        return input.path === "raw" ? { status: 202, body: new Uint8Array([1, 2]), contentType: "application/x-protobuf" } : { status: 200, body: "ok" };
      },
    },
    show: ({ sources }) => ({ summary: `${sources.got.data} in` }),
  });
  return { pack, got, has };
}

test("nothing gets in without the pack's own live token", async () => {
  let now = 1_000_000;
  const [a, b] = [inbox(), inbox("other")];
  const t = await startPacks([a.pack, b.pack], { now: () => now });
  const send = async (token?: string, id = "inbox") => (await t.ingest(id, "v1/x", { token, body: "hi" }))!.status;
  const { ingest } = a.has.ctx;
  assert.equal(ingest.url, "http://127.0.0.1:4849/ingest/inbox");
  assert.equal(await ingest.token(), undefined);
  assert.deepEqual([await send(), await send("dvi_guess"), await send(`dvi_${"a".repeat(43)}`)], [401, 401, 401]);

  const first = await ingest.newToken();
  assert.deepEqual(await ingest.token(), { madeAt: now });
  now += 5;
  assert.equal(await send(first), 200);
  assert.deepEqual(await ingest.token(), { madeAt: now - 5, usedAt: now });
  assert.equal(await send(first, "other"), 401, "another pack's");
  const { results } = await t.db.prepare("SELECT * FROM sqlite_master").all();
  assert.ok(!JSON.stringify(results).includes(first) && !t.lines.join().includes(first));

  const second = await ingest.newToken();
  assert.deepEqual([await send(first), await send(second)], [401, 200], "a new one takes the old one's place");
  await ingest.revoke();
  assert.equal(await send(second), 401);
  assert.equal(await ingest.token(), undefined);
  assert.equal(a.got.length, 2);
  assert.equal(b.got.length, 0);
});

test("the pack gets the body and its type, and the app gets how it went", async () => {
  const { pack, got, has } = inbox();
  let now = 0;
  const t = await startPacks([pack], { now: () => now });
  const token = await has.ctx.ingest.newToken();
  const raw = (await t.ingest("inbox", "raw", { token, body: "abc", headers: { "content-type": "a/b", "content-encoding": "gzip", cookie: "c=1" } }))!;
  assert.deepEqual([raw.status, raw.headers.get("content-type"), [...new Uint8Array(await raw.arrayBuffer())]], [202, "application/x-protobuf", [1, 2]]);
  assert.deepEqual(got, [{ path: "raw", body: new TextEncoder().encode("abc"), contentType: "a/b", contentEncoding: "gzip" }]);

  assert.equal((await t.ingest("inbox", "x", { token, body: "elevenbytes" }))!.status, 413);
  const boom = (await t.ingest("inbox", "boom", { token }))!;
  assert.equal(boom.status, 500);
  assert.doesNotMatch(await boom.text(), /secret/);
  assert.match(t.lines.join(), /Pack inbox: .*a secret reason/);
  assert.equal((await t.ingest("inbox", "x", { token }))!.status, 429, "the fourth in a minute");
  now += 60_000;
  assert.equal((await t.ingest("inbox", "x", { token }))!.status, 200);
  assert.equal((await t.ingest("inbox", "quiet", { token }))!.status, 204, "an answer with no body");
});

test("a pack that takes nothing has no address", async () => {
  let said = "";
  const quiet = definePack({ id: "quiet", name: "Quiet", icon: "chart", about: "Q.", sources: { x: source({ load: async (ctx) => { try { return ctx.ingest.url; } catch (e) { return (said = (e as Error).message); } } }) }, show: () => ({ summary: "" }) });
  const t = await startPacks([quiet]);
  assert.match(said, /nowhere for apps to send to/);
  assert.equal(await t.ingest("quiet", "x"), undefined);
  assert.equal(await t.ingest("nope", "x"), undefined);
});

test("on one's own machine it answers posts to its own address, without the cookie, and nothing else", async (t) => {
  const codeDir = mkdtempSync(join(tmpdir(), "dovre-ingest-"));
  t.after(() => rmSync(codeDir, { recursive: true, force: true }));
  mkdirSync(join(codeDir, "shop", ".git"), { recursive: true });
  writeFileSync(join(codeDir, "shop", ".git", "config"), '[remote "origin"]\n\turl = https://github.com/acme/shop.git\n');
  const { pack, got, has } = inbox();
  const engine = ((_routes: string[], q: string) => q) as unknown as CommandEngine;
  const d = await createLocalWorkspace({ packs: [pack], owners: "acme", codeDir, token: "secret", port: 4999, engine, log: () => {} });
  const { ingest } = has.ctx;
  assert.equal(ingest.url, "http://127.0.0.1:4999/ingest/inbox");
  const headers = { authorization: `Bearer ${await ingest.newToken()}` };
  const send = async (url: string, init: RequestInit = {}) => (await d.fetch(new Request(url, { method: "POST", headers, body: "hi", ...init }))).status;
  assert.equal(await send(`${ingest.url}/v1/traces`), 200);
  assert.equal(got[0]!.path, "v1/traces");
  assert.equal(await send(`${ingest.url}/v1/traces`, { headers: { cookie: "dovre_canary=secret" } }), 401, "the cookie isn't the token");
  assert.equal(await send("http://evil.example/ingest/inbox/v1/traces"), 404);
  assert.equal(await send("http://127.0.0.1:4999/ingest/tasks/x"), 404);
  assert.equal(await send(`${ingest.url}/v1/traces`, { method: "GET", body: undefined }), 404);
  assert.equal(await send("http://127.0.0.1:4999/?q=now", { method: "GET", body: undefined }), 404, "the token opens nothing else");
  assert.equal(got.length, 1);
});
