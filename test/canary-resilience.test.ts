import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { formatRelativeAge, statusView } from "../src/canary/host/status.ts";
import { createHostedWorker, type HostedBindings } from "../src/canary/hosted-worker.ts";
import type { D1 } from "../src/db.ts";

const b64url = (data: string | Uint8Array) =>
  Buffer.from(data).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");

async function makeJwtSigner(kid: string, issuer: string, aud: string) {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const pubJwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid, alg: "RS256", use: "sig" };
  const jwksFetch: typeof fetch = async () => new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
  const sign = async (claims: Record<string, unknown>) => {
    const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid }));
    const nowSec = Math.floor(Date.now() / 1000);
    const body = b64url(JSON.stringify({ iss: issuer, aud, exp: nowSec + 300, ...claims }));
    const input = new TextEncoder().encode(`${header}.${body}`);
    const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, input));
    return `${header}.${body}.${b64url(sig)}`;
  };
  return { jwksFetch, sign };
}

function unmigratedD1(): D1 {
  const sql = new DatabaseSync(":memory:");
  const wrap = (query: string, params: unknown[] = []) => ({
    bind: (...next: unknown[]) => wrap(query, next),
    async first<T>() {
      return (sql.prepare(query).get(...(params as [])) as T | undefined) ?? null;
    },
    async all<T>() {
      return { results: sql.prepare(query).all(...(params as [])) as T[] };
    },
    async run() {
      const info = sql.prepare(query).run(...(params as []));
      return { meta: { changes: Number(info.changes ?? 0) } };
    },
  });
  return { prepare: (q: string) => wrap(q) } as unknown as D1;
}

test("statusView reports source health metrics, relative age, and refresh action", () => {
  const now = 1_700_000_000_000;
  assert.equal(formatRelativeAge(null, now), "never");
  assert.equal(formatRelativeAge(now - 5_000, now), "just now");
  assert.equal(formatRelativeAge(now - 5 * 60_000, now), "5m ago");
  assert.equal(formatRelativeAge(now - 3 * 3600_000, now), "3h ago");

  const view = statusView(
    {
      git: { id: "git", label: "Commits", state: "ok", data: null, updatedAt: now - 10_000, lastAttemptAt: now, error: null, generation: 1 },
      github: { id: "github", label: "GitHub", state: "stale", data: null, updatedAt: now - 120_000, lastAttemptAt: now, error: "rate limited", generation: 2 },
      deploys: { id: "deploys", label: "Deploys", state: "error", data: null, updatedAt: null, lastAttemptAt: now, error: "502", generation: 1 },
      shop: { id: "shop", label: "Shop", state: "offline", data: null, updatedAt: null, lastAttemptAt: null, error: null, generation: 0 },
    },
    { now, refreshEnabled: true },
  );
  assert.equal(view.command, "status");
  assert.equal(view.summary, "1 error · 1 stale · 1 healthy · 1 offline");
  assert.equal(view.actions?.[0]?.op, "system.refresh");
  assert.ok(view.blocks?.length === 2);
});

test("createWorkspaceApp onError returns safe JSON for /api/* and escaped HTML for pages", async () => {
  const app = createWorkspaceApp(() => {
    throw new Error("SECRET_STACK_TRACE_TOKEN");
  }, "tok");

  const apiRes = await app.request("http://localhost/api/view?q=now", {
    headers: { cookie: "dovre_canary=tok" },
  });
  assert.equal(apiRes.status, 500);
  const apiBody = (await apiRes.json()) as { error: string; code: string };
  assert.equal(apiBody.code, "internal_error");
  assert.doesNotMatch(JSON.stringify(apiBody), /SECRET_STACK_TRACE_TOKEN/);

  const htmlRes = await app.request("http://localhost/?q=now", {
    headers: { cookie: "dovre_canary=tok" },
  });
  assert.equal(htmlRes.status, 500);
  const htmlBody = await htmlRes.text();
  assert.match(htmlBody, /Something went wrong/);
  assert.match(htmlBody, /Back to Now/);
  assert.doesNotMatch(htmlBody, /SECRET_STACK_TRACE_TOKEN/);
  assert.doesNotMatch(htmlBody, /\sstyle="/i);
});

test("hosted worker survives unmigrated D1, loads GitHub commits, coalesces SWR, and handles system.refresh", async (t) => {
  const wasmPath = "dist/canary/resolve.wasm";
  if (!existsSync(wasmPath)) {
    t.skip("dist/canary/resolve.wasm not built");
    return;
  }
  const wasm = await WebAssembly.compile(readFileSync(wasmPath));
  const issuer = "https://team.cloudflareaccess.com";
  const aud = "resilience-aud";
  const { jwksFetch, sign } = await makeJwtSigner("r1", issuer, aud);
  const jwt = await sign({ email: "alice@example.com" });

  let clock = Date.UTC(2026, 11, 27, 12, 0, 0);
  let commitCalls = 0;
  const sha = "a".repeat(40);
  const fakeFetch: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/commits")) {
      commitCalls += 1;
      return new Response(
        JSON.stringify([{ sha, commit: { message: "feat: hosted commit fallback", author: { date: "2026-12-27T11:55:00Z" } } }]),
        { status: 200 },
      );
    }
    if (url.includes("/issues")) return new Response("[]", { status: 200 });
    if (url.includes("/pulls")) return new Response("[]", { status: 200 });
    if (url.includes("/actions/runs")) return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
    return new Response("{}", { status: 200 });
  };

  const env: HostedBindings = {
    DB: unmigratedD1(),
    CF_ACCESS_TEAM: "team",
    CF_ACCESS_AUD: aud,
    ALLOWED_EMAILS: "alice@example.com",
    CANARY_REPOS: "owner/app",
    REPO_OWNERS: "owner",
    GITHUB_TOKEN: "fake-token",
  };
  const worker = createHostedWorker({
    wasm,
    authOverrides: { fetchFn: jwksFetch },
    fetchFn: fakeFetch,
    now: () => clock,
    refreshTtlMs: 30_000,
  });
  const headers = { "cf-access-jwt-assertion": jwt };

  // Cold start succeeds even without core `actions` table migrated.
  const statusRes = await worker.fetch(new Request("https://dovre.example.com/api/view?q=status", { headers }), env);
  assert.equal(statusRes.status, 200);
  const statusBody = await statusRes.text();
  assert.match(statusBody, /System status/);
  assert.match(statusBody, /system\.refresh/);

  // GitHub commits fallback populates `packs commits`.
  const commitsRes = await worker.fetch(new Request("https://dovre.example.com/api/view?q=packs+commits", { headers }), env);
  assert.equal(commitsRes.status, 200);
  assert.match(await commitsRes.text(), /hosted commit fallback/);

  // Stale-while-revalidate coalesces across concurrent fetches after TTL.
  const before = commitCalls;
  clock += 31_000;
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p) };
  await Promise.all([
    worker.fetch(new Request("https://dovre.example.com/api/view?q=status", { headers }), env, ctx),
    worker.fetch(new Request("https://dovre.example.com/api/view?q=status", { headers }), env, ctx),
  ]);
  assert.equal(pending.length, 1);
  await Promise.all(pending);
  assert.equal(commitCalls, before + 1);
});

test("a request that ends during start-up or a refresh leaves nobody else waiting on it", async (t) => {
  const wasmPath = "dist/canary/resolve.wasm";
  if (!existsSync(wasmPath)) {
    t.skip("dist/canary/resolve.wasm not built");
    return;
  }
  const wasm = await WebAssembly.compile(readFileSync(wasmPath));
  let clock = Date.UTC(2026, 11, 29, 8, 0, 0);
  let reads = 0;
  let ended = true;
  // On a Worker, what a request was reading when it ended never answers.
  const fetchFn: typeof fetch = async (input) => {
    if (String(input).includes("/commits")) {
      reads += 1;
      if (ended) return new Promise<Response>(() => {});
    }
    return new Response("[]", { status: 200 });
  };
  const worker = createHostedWorker({ wasm, fetchFn, now: () => clock, refreshTtlMs: 30_000 });
  const env: HostedBindings = { CANARY_REPOS: "owner/app", REPO_OWNERS: "owner", GITHUB_TOKEN: "fake-token" };
  const kept: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void kept.push(p) };
  const load = () => worker.fetch(new Request("https://dovre.example.com/"), env, ctx);
  const settle = () => new Promise((done) => setTimeout(done, 20));

  void load();
  await settle();
  assert.equal(reads, 1);
  assert.equal(kept.length, 1, "start-up goes on after its visitor has left");
  ended = false;
  // Access isn't set up here, so a Worker that started answers 404, and one that didn't 503.
  assert.equal((await load()).status, 404);
  assert.equal(reads, 2);

  // A refresh that's cut off holds the next one back for a minute, not for good, and never cron.
  ended = true;
  clock += 31_000;
  await load();
  await settle();
  assert.equal(reads, 3);
  ended = false;
  clock += 31_000;
  await load();
  await settle();
  assert.equal(reads, 3);
  assert.equal((await worker.scheduled({}, env, ctx)).refreshed, true);
  assert.equal(reads, 4);
  clock += 61_000;
  await load();
  await settle();
  assert.equal(reads, 5);
});
