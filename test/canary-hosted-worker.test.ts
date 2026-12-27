import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { recentActions } from "../src/actions/deploys.ts";
import type { ServiceBinding } from "../src/canary/hosted.ts";
import { createHostedCanaryWorker, type HostedCanaryBindings } from "../src/canary/hosted-worker.ts";
import { d1Kv } from "../src/canary/persistence.ts";
import type { SkribbSnapshot } from "../src/canary/skribb.ts";
import { openDb } from "../src/db.ts";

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

function makeSnapshot(extraStartups: SkribbSnapshot["startups"] = []): SkribbSnapshot {
  return {
    generatedAt: "2026-12-27T10:00:00Z",
    requests24h: 1200,
    errorRatePct: 0.1,
    checksFailing: 0,
    checksTotal: 5,
    mrrNok: 25_000,
    mrrDeltaPct: 4.2,
    startups: extraStartups,
    jobs: [{ name: "reconcile-stripe", state: "ok", lastOk: "1h ago" }],
    accounts: [
      { id: "ola", handle: "ola.skribb.no", email: "ola@example.com", archetype: "active-writer", status: "active", plan: "paid", posts: 12, updatedAt: "2026-12-26T09:00:00Z" },
    ],
    requestTrend: { labels: ["Mon", "Tue"], values: [500, 700] },
    revenueMonths: { labels: ["Nov", "Dec"], values: [24_000, 25_000] },
    signups: { labels: ["Nov", "Dec"], activeWriters: [3, 4], domainOnly: [1, 2], trials: [2, 1] },
  };
}

test("d1Kv persists values, supports delete, and expires TTL rows", async () => {
  const db = openDb({ path: ":memory:" });
  let clock = 1_000_000;
  const kv = d1Kv(db.DB, { now: () => clock });

  assert.equal(await kv.get("missing"), null);
  await kv.put("skin", "workbench");
  assert.equal(await kv.get("skin"), "workbench");
  await kv.put("temp", "abc", { expirationTtl: 10 });
  assert.equal(await kv.get("temp"), "abc");
  clock += 10_001;
  assert.equal(await kv.get("temp"), null);
  await kv.delete("skin");
  assert.equal(await kv.get("skin"), null);
});

test("createHostedCanaryWorker serves Access-protected views, persists prefs/actions, and runs scheduled()", async (t) => {
  const wasmPath = "dist/canary/resolve.wasm";
  if (!existsSync(wasmPath)) {
    t.skip("dist/canary/resolve.wasm not built (run pnpm canary:build first)");
    return;
  }
  const wasm = await WebAssembly.compile(readFileSync(wasmPath));

  // Fail closed when Access env is unset.
  const closedWorker = createHostedCanaryWorker({ wasm });
  const closedRes = await closedWorker.fetch(new Request("https://dovre.example.com/"), {});
  assert.equal(closedRes.status, 404);

  const db = openDb({ path: ":memory:" });
  const issuer = "https://team.cloudflareaccess.com";
  const aud = "canary-aud";
  const { jwksFetch, sign } = await makeJwtSigner("wk1", issuer, aud);
  const aliceJwt = await sign({ email: "alice@example.com" });

  let snap = makeSnapshot();
  const skribbCalls: { method: string; url: string; body?: string }[] = [];
  const skribbBinding: ServiceBinding = {
    async fetch(input, init) {
      const url = typeof input === "string" ? input : input.url;
      const method = init?.method ?? "GET";
      skribbCalls.push({ method, url, body: typeof init?.body === "string" ? init.body : undefined });
      if (method === "GET" && url.endsWith("/ops/snapshot")) {
        return new Response(JSON.stringify(snap), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, message: "Toggled" }), { status: 200 });
    },
  };

  const env: HostedCanaryBindings = {
    DB: db.DB,
    CF_ACCESS_TEAM: "team",
    CF_ACCESS_AUD: aud,
    ALLOWED_EMAILS: "alice@example.com",
    CANARY_REPOS: "owner/app",
    REPO_OWNERS: "owner",
    SKRIBB: skribbBinding,
    SKRIBB_OPS_SECRET: "secret-token-1234",
  };
  const worker = createHostedCanaryWorker({ wasm, authOverrides: { fetchFn: jwksFetch } });

  const authHeaders = { "cf-access-jwt-assertion": aliceJwt };
  assert.equal((await worker.fetch(new Request("https://dovre.example.com/"), env)).status, 404);
  for (const path of [
    "/?skin=workbench",
    "/api/view?q=packs+skribb",
    "/api/view?q=packs+skribb+tab+revenue",
    "/api/view?q=packs+tasks",
  ]) {
    const res = await worker.fetch(new Request("https://dovre.example.com" + path, { headers: authHeaders }), env);
    assert.equal(res.status, 200, path);
  }

  // Persisted workbench skin is stored in D1 canary_kv scoped to alice@example.com.
  const kvRow = await db.DB.prepare("SELECT value FROM canary_kv WHERE key = ?")
    .bind("shell:viewer:alice@example.com")
    .first<{ value: string }>();
  assert.ok(kvRow && JSON.parse(kvRow.value).skin === "workbench");

  // POST /act creates a task and audits actor.
  const createTaskRes = await worker.fetch(
    new Request("https://dovre.example.com/act", {
      method: "POST",
      headers: {
        ...authHeaders,
        origin: "https://dovre.example.com",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        command: "packs tasks",
        actionId: "create",
        op: "tasks.create",
        version: "list",
        field_title: "Verify hosted canary",
        field_kind: "task",
        field_priority: "high",
      }),
    }),
    env,
  );
  assert.equal(createTaskRes.status, 303);
  assert.match(createTaskRes.headers.get("location") ?? "", /act=ok/);

  // POST /act toggles a Skribb account via SKRIBB service binding.
  const toggleRes = await worker.fetch(
    new Request("https://dovre.example.com/act", {
      method: "POST",
      headers: {
        ...authHeaders,
        origin: "https://dovre.example.com",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        command: "packs skribb show acct-ola",
        actionId: "toggle-ola",
        op: "skribb.account.toggle",
        version: "active:2026-12-26T09:00:00Z",
        field_status: "paused",
        field_reason: "maintenance",
      }),
    }),
    env,
  );
  assert.equal(toggleRes.status, 303);
  assert.match(toggleRes.headers.get("location") ?? "", /act=ok/);
  assert.ok(skribbCalls.some((c) => c.method === "POST" && c.url.endsWith("/ops/accounts/ola/status")));

  const actions = await recentActions(db.DB, 5);
  assert.equal(actions[0]!.kind, "skribb.account.toggle");
  assert.equal(actions[0]!.actor, "alice@example.com");
  assert.equal(actions[1]!.kind, "tasks.create");
  assert.equal(actions[1]!.actor, "alice@example.com");

  // Cron first look suppresses standing alerts; newly appeared failure notifies once.
  const tick1 = await worker.scheduled({}, env);
  assert.equal(tick1.refreshed, true);
  assert.equal(tick1.notified, 0);

  snap = makeSnapshot([
    { id: "new-fail", domain: "new.skribb.no", step: "seed", tries: 1, error: "boom", at: "2026-12-27T10:05:00Z" },
  ]);
  const tick2 = await worker.scheduled({}, env);
  assert.equal(tick2.refreshed, true);
  assert.equal(tick2.notified, 1);
  const tick3 = await worker.scheduled({}, env);
  assert.equal(tick3.notified, 0);
});
