import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { recentActions } from "../src/actions/deploys.ts";
import { decideHostedDeploy, rejectHostedSuperseded } from "../src/canary/deploys.ts";
import { createHostedCanaryWorker, type HostedCanaryBindings } from "../src/canary/hosted-worker.ts";
import { openDb } from "../src/db.ts";
import type { Ghe } from "../src/sources/ghe.ts";

const SHA = "a".repeat(40);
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

test("decideHostedDeploy and rejectHostedSuperseded review waiting runs safely", async () => {
  const db = openDb({ path: ":memory:" });
  const reviewed: { run: number; state: string }[] = [];
  const ghe: Ghe = {
    host: "github.com",
    async rest<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
      if (path.endsWith("/runs/101/pending_deployments") && !init?.method) {
        return [{ environment: { id: 1, name: "production" }, current_user_can_approve: true }] as T;
      }
      if (path.endsWith("/runs/99/pending_deployments") && !init?.method) {
        return [] as T;
      }
      if (path.includes("/pending_deployments") && init?.method === "POST") {
        const m = /runs\/(\d+)\//.exec(path);
        const body = init.body as { state: string };
        reviewed.push({ run: Number(m![1]), state: body.state });
        return {} as T;
      }
      if (path.includes("?status=waiting")) {
        return {
          workflow_runs: [
            { id: 202, name: "Deploy", display_title: "New", actor: { login: "ola" }, created_at: "2026-12-27T12:00:00Z", html_url: "https://github.com/o/r/actions/runs/202", head_sha: SHA, head_branch: "main" },
            { id: 201, name: "Deploy", display_title: "Old", actor: { login: "ola" }, created_at: "2026-12-27T11:00:00Z", html_url: "https://github.com/o/r/actions/runs/201", head_sha: SHA, head_branch: "main" },
          ],
        } as T;
      }
      if (path.endsWith("/runs/201/pending_deployments") && !init?.method) {
        return [{ environment: { id: 1, name: "production" }, current_user_can_approve: true }] as T;
      }
      return {} as T;
    },
    async graphql<T>(): Promise<T> {
      throw new Error("unused");
    },
  };

  assert.equal((await decideHostedDeploy(ghe, db.DB, "owner/app", 99, "approved")).ok, false);
  assert.equal((await decideHostedDeploy(ghe, db.DB, "owner/app", 101, "approved")).ok, true);
  assert.deepEqual(reviewed, [{ run: 101, state: "approved" }]);

  const sup = await rejectHostedSuperseded(ghe, db.DB, "owner/app", "Deploy");
  assert.equal(sup.ok, true);
  assert.deepEqual(sup.ids, [201]);
  assert.deepEqual(reviewed.at(-1), { run: 201, state: "rejected" });
});

test("hosted canary worker renders two-click deploy approval, audits actor, and rejects stale version", async (t) => {
  const wasmPath = "dist/canary/resolve.wasm";
  if (!existsSync(wasmPath)) {
    t.skip("dist/canary/resolve.wasm not built");
    return;
  }
  const wasm = await WebAssembly.compile(readFileSync(wasmPath));
  const db = openDb({ path: ":memory:" });
  const issuer = "https://team.cloudflareaccess.com";
  const aud = "deploy-aud";
  const { jwksFetch, sign } = await makeJwtSigner("d1", issuer, aud);
  const jwt = await sign({ email: "alice@example.com" });

  const calls: { url: string; method: string; body?: string }[] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ url, method, body: typeof init?.body === "string" ? init.body : undefined });
    if (url.includes("/actions/runs?status=waiting")) {
      return new Response(
        JSON.stringify({
          workflow_runs: [
            {
              id: 501,
              name: "Deploy web",
              display_title: "Release v2",
              actor: { login: "alice" },
              created_at: "2026-12-27T11:50:00Z",
              html_url: "https://github.com/owner/app/actions/runs/501",
              head_sha: SHA,
              head_branch: "main",
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes("/pending_deployments") && method === "GET") {
      return new Response(
        JSON.stringify([{ environment: { id: 10, name: "production" }, current_user_can_approve: true }]),
        { status: 200 },
      );
    }
    if (url.includes("/pending_deployments") && method === "POST") {
      return new Response("{}", { status: 200 });
    }
    if (url.includes("/issues") || url.includes("/pulls") || url.includes("/commits")) {
      return new Response("[]", { status: 200 });
    }
    return new Response("{}", { status: 200 });
  };

  const env: HostedCanaryBindings = {
    DB: db.DB,
    CF_ACCESS_TEAM: "team",
    CF_ACCESS_AUD: aud,
    ALLOWED_EMAILS: "alice@example.com",
    CANARY_REPOS: "owner/app",
    REPO_OWNERS: "owner",
    GITHUB_TOKEN: "fake-token",
  };
  const worker = createHostedCanaryWorker({ wasm, authOverrides: { fetchFn: jwksFetch }, fetchFn: fakeFetch });
  const headers = { "cf-access-jwt-assertion": jwt };

  const html = await (
    await worker.fetch(new Request("https://dovre.example.com/?q=packs+deploys+show+501", { headers }), env)
  ).text();
  assert.match(html, /class="confirm"/);
  assert.match(html, /Approve/);

  // Stale version refused before hitting GitHub POST
  const staleRes = await worker.fetch(
    new Request("https://dovre.example.com/act", {
      method: "POST",
      headers: {
        ...headers,
        origin: "https://dovre.example.com",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        command: "packs deploys show 501",
        actionId: "approve",
        op: "deploys.approve",
        version: "0".repeat(40),
      }),
    }),
    env,
  );
  assert.equal(staleRes.status, 303);
  assert.match(staleRes.headers.get("location") ?? "", /act=err/);
  assert.ok(!calls.some((c) => c.method === "POST"));

  // Valid approve calls pending_deployments POST and records actor
  const okRes = await worker.fetch(
    new Request("https://dovre.example.com/act", {
      method: "POST",
      headers: {
        ...headers,
        origin: "https://dovre.example.com",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        command: "packs deploys show 501",
        actionId: "approve",
        op: "deploys.approve",
        version: SHA,
      }),
    }),
    env,
  );
  assert.equal(okRes.status, 303);
  assert.match(okRes.headers.get("location") ?? "", /act=ok/);
  const postCall = calls.find((c) => c.method === "POST" && c.url.includes("/pending_deployments"));
  assert.ok(postCall);
  assert.equal(JSON.parse(postCall.body!).state, "approved");

  const logged = await recentActions(db.DB, 5);
  assert.ok(logged.some((a) => a.kind === "deploy.approve" && a.ok === 1 && a.actor === "alice@example.com"));
});
