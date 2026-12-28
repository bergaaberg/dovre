import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { recentActions } from "../src/actions/deploys.ts";
import { createHostedWorker, type HostedBindings } from "../src/canary/hosted-worker.ts";
import { d1Kv } from "../src/canary/persistence.ts";
import { REPORT_NAMES, type SkribbRpc } from "../src/canary/skribb.ts";
import { openDb } from "../src/db.ts";
import { reports } from "./skribb-ops.ts";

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

/** Skribb's RPC entrypoint, as the hosted Worker is given it, with each operator write recorded. */
function fakeOps() {
  const all = reports();
  const writes: unknown[][] = [];
  return {
    all,
    writes,
    ops: {
      ...Object.fromEntries(REPORT_NAMES.map((name) => [name, async () => all[name]])),
      suspender: async (...args: unknown[]) => { writes.push(args); return { outcome: "ok" }; },
    } as SkribbRpc,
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

test("createHostedWorker serves Access-protected views, persists prefs/actions, and runs scheduled()", async (t) => {
  const wasmPath = "dist/canary/resolve.wasm";
  if (!existsSync(wasmPath)) {
    t.skip("dist/canary/resolve.wasm not built (run pnpm canary:build first)");
    return;
  }
  const wasm = await WebAssembly.compile(readFileSync(wasmPath));

  // Fail closed when Access env is unset.
  const closedWorker = createHostedWorker({ wasm });
  const closedRes = await closedWorker.fetch(new Request("https://dovre.example.com/"), {});
  assert.equal(closedRes.status, 404);

  const db = openDb({ path: ":memory:" });
  const issuer = "https://team.cloudflareaccess.com";
  const aud = "canary-aud";
  const { jwksFetch, sign } = await makeJwtSigner("wk1", issuer, aud);
  const aliceJwt = await sign({ email: "alice@example.com" });

  const skribb = fakeOps();
  const env: HostedBindings = {
    DB: db.DB,
    CF_ACCESS_TEAM: "team",
    CF_ACCESS_AUD: aud,
    ALLOWED_EMAILS: "alice@example.com",
    CANARY_REPOS: "owner/app",
    REPO_OWNERS: "owner",
    SKRIBB: skribb.ops,
  };
  const worker = createHostedWorker({ wasm, authOverrides: { fetchFn: jwksFetch } });

  const authHeaders = { "cf-access-jwt-assertion": aliceJwt };
  assert.equal((await worker.fetch(new Request("https://dovre.example.com/"), env)).status, 404);
  for (const path of [
    "/?skin=workbench",
    "/api/view?q=packs+skribb",
    "/api/view?q=packs+skribb+tab+revenue",
    "/api/view?q=packs+skribb+accounts+--type+publication+--view+active",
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
        actionId: "pause-ola",
        op: "skribb.account.toggle",
        version: "active",
      }),
    }),
    env,
  );
  assert.equal(toggleRes.status, 303);
  assert.match(toggleRes.headers.get("location") ?? "", /act=ok/);
  assert.deepEqual(skribb.writes, [["alice@example.com", { writerId: "ola" }]]);

  const actions = await recentActions(db.DB, 5);
  assert.equal(actions[0]!.kind, "skribb.account.toggle");
  assert.equal(actions[0]!.actor, "alice@example.com");
  assert.equal(actions[1]!.kind, "tasks.create");
  assert.equal(actions[1]!.actor, "alice@example.com");

  // Cron first look suppresses standing alerts; newly appeared failure notifies once.
  const tick1 = await worker.scheduled({}, env);
  assert.equal(tick1.refreshed, true);
  assert.equal(tick1.notified, 0);

  const feed = skribb.all.helse.feed;
  assert.ok("data" in feed);
  feed.data.provisioningFailures.push({ handle: "new-fail", hostname: "new.skribb.no", step: "seed", error: "boom", attempts: 1, updatedAt: "2026-12-27T10:05:00Z" });
  const tick2 = await worker.scheduled({}, env);
  assert.equal(tick2.refreshed, true);
  assert.equal(tick2.notified, 1);
  const tick3 = await worker.scheduled({}, env);
  assert.equal(tick3.notified, 0);
});

test("hosted SQL runner reads this instance's DB only when db.wasm is given, and never writes", async (t) => {
  if (!existsSync("dist/canary/db.wasm")) {
    t.skip("dist/canary/db.wasm not built (run pnpm canary:build first)");
    return;
  }
  const mod = (name: string) => new WebAssembly.Module(readFileSync(`dist/canary/${name}.wasm`));
  const db = openDb({ path: ":memory:" });
  const aud = "canary-aud";
  const { jwksFetch, sign } = await makeJwtSigner("wk2", "https://team.cloudflareaccess.com", aud);
  const headers = { "cf-access-jwt-assertion": await sign({ email: "alice@example.com" }) };
  const env: HostedBindings = {
    DB: db.DB,
    CF_ACCESS_TEAM: "team",
    CF_ACCESS_AUD: aud,
    ALLOWED_EMAILS: "alice@example.com",
    CANARY_REPOS: "owner/app",
    REPO_OWNERS: "owner",
  };
  const base = "https://dovre.example.com";
  const run = (worker: ReturnType<typeof createHostedWorker>, sql: string) =>
    worker.fetch(
      new Request(base + "/act", {
        method: "POST",
        headers: { ...headers, origin: base, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          command: "packs db query",
          actionId: "run-sql",
          op: "db.query",
          version: "readonly-v1",
          field_sql: sql,
          field_limit: "25",
          field_csv: "on",
        }),
      }),
      env,
    );

  const on = createHostedWorker({ wasm: mod("resolve"), dbWasm: mod("db"), tableWasm: mod("table"), authOverrides: { fetchFn: jwksFetch } });
  const ok = await run(on, "SELECT 'from-' || 'runner' AS marker");
  assert.equal(ok.status, 303);
  const loc = ok.headers.get("location") ?? "";
  assert.match(decodeURIComponent(loc), /packs db run q-[0-9a-f-]{13}/);
  const page = await (await on.fetch(new Request(base + loc, { headers }), env)).text();
  assert.match(page, /from-runner/);
  assert.match(page, /Safe CSV/);

  await db.DB.prepare("INSERT INTO settings (key, value, at) VALUES ('keep', '1', 'now')").run();
  const bad = await run(on, "DELETE FROM settings");
  assert.match(bad.headers.get("location") ?? "", /act=err/);
  assert.equal((await db.DB.prepare("SELECT count(*) AS n FROM settings WHERE key = 'keep'").first<{ n: number }>())?.n, 1);

  const off = createHostedWorker({ wasm: mod("resolve"), authOverrides: { fetchFn: jwksFetch } });
  assert.doesNotMatch((await run(off, "SELECT 1")).headers.get("location") ?? "", /run/);
});

test("Database page loads beside D1's own unreadable tables, and a failed read says so", async (t) => {
  if (!existsSync("dist/canary/db.wasm")) {
    t.skip("dist/canary/db.wasm not built (run pnpm canary:build first)");
    return;
  }
  t.mock.method(console, "error", () => {});
  const mod = (name: string) => new WebAssembly.Module(readFileSync(`dist/canary/${name}.wasm`));
  const { DB, raw } = openDb({ path: ":memory:" });
  raw.exec('CREATE TABLE "_cf_KV" (key TEXT PRIMARY KEY, value BLOB)');
  let refuse = /_cf_KV/;
  const d1 = new Proxy(DB, {
    get(target, prop) {
      if (prop === "prepare") {
        return (sql: string) => {
          if (refuse.test(sql)) throw new Error("D1_ERROR: not authorized: SQLITE_AUTH");
          return target.prepare(sql);
        };
      }
      const v = Reflect.get(target, prop);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  const aud = "canary-aud";
  const { jwksFetch, sign } = await makeJwtSigner("wk3", "https://team.cloudflareaccess.com", aud);
  const headers = { "cf-access-jwt-assertion": await sign({ email: "alice@example.com" }) };
  const env: HostedBindings = {
    DB: d1,
    CF_ACCESS_TEAM: "team",
    CF_ACCESS_AUD: aud,
    ALLOWED_EMAILS: "alice@example.com",
    CANARY_REPOS: "owner/app",
    REPO_OWNERS: "owner",
  };
  const worker = createHostedWorker({ wasm: mod("resolve"), dbWasm: mod("db"), tableWasm: mod("table"), authOverrides: { fetchFn: jwksFetch } });
  const page = async (q: string) =>
    (await worker.fetch(new Request(`https://dovre.example.com/?q=${encodeURIComponent(q)}`, { headers }), env)).text();

  // Every table is linked (names that start with _ are listed without a link).
  const names = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_*'").all() as { name: string }[];
  const overview = await page("packs db");
  assert.match(overview, /Schema objects/);
  assert.match(overview, /name="field_sql"/);
  for (const { name } of names) assert.ok(overview.includes(`packs%20db%20table%20${name}`) || overview.includes(`packs+db+table+${name}`), name);
  assert.doesNotMatch(overview, /_cf_KV/);
  assert.match(await page("packs db table settings"), /Sample rows/);

  refuse = /sqlite_master/;
  assert.match(await page("packs db"), /The latest details couldn&#39;t be read|The latest details couldn't be read/);
});

test("a failed start answers 503 and the next request starts afresh", async (t) => {
  const wasmPath = "dist/canary/resolve.wasm";
  if (!existsSync(wasmPath)) {
    t.skip("dist/canary/resolve.wasm not built (run pnpm canary:build first)");
    return;
  }
  const logged = t.mock.method(console, "error", () => {});
  let fail = true;
  const worker = createHostedWorker({
    wasm: new WebAssembly.Module(readFileSync(wasmPath)),
    extraPacks: () => {
      if (fail) throw new Error("secret detail");
      return [];
    },
  });
  const get = () => worker.fetch(new Request("https://dovre.example.com/"), { CANARY_REPOS: "owner/app" });
  const down = await get();
  assert.equal(down.status, 503);
  assert.doesNotMatch(await down.text(), /secret detail/);
  assert.equal(logged.mock.callCount(), 1);
  fail = false;
  assert.equal((await get()).status, 404);
});

test("Logs shows up once Cloudflare is set, and its search box opens a page any Worker copy can answer", async (t) => {
  const wasmPath = "dist/canary/resolve.wasm";
  if (!existsSync(wasmPath)) return t.skip("dist/canary/resolve.wasm not built (run pnpm canary:build first)");
  const { jwksFetch, sign } = await makeJwtSigner("wk-logs", "https://team.cloudflareaccess.com", "logs-aud");
  const headers = { "cf-access-jwt-assertion": await sign({ email: "alice@example.com" }) };
  const asked: string[] = [];
  const start = async () => createHostedWorker({
    wasm: await WebAssembly.compile(readFileSync(wasmPath)),
    authOverrides: { fetchFn: jwksFetch },
    fetchFn: async (url, init) => {
      asked.push(String(init?.body));
      return Response.json({ success: true, result: { calculations: [], events: { count: 1, events: [{ timestamp: Date.now(), $metadata: { service: "shop-web", message: "D1_ERROR: gone" } }] } } });
    },
  });
  const plain: HostedBindings = { CF_ACCESS_TEAM: "team", CF_ACCESS_AUD: "logs-aud", ALLOWED_EMAILS: "alice@example.com", CANARY_REPOS: "owner/app" };
  const env = { ...plain, CF_ACCOUNT_ID: "acct", CF_API_TOKEN: "tok" };
  assert.equal((await (await start()).fetch(new Request("https://dovre.example.com/api/view?q=packs+logs", { headers }), plain)).status, 400);

  const search = await (await start()).fetch(new Request("https://dovre.example.com/act", {
    method: "POST",
    headers: { ...headers, origin: "https://dovre.example.com", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ command: "packs logs worker shop-web", actionId: "search", op: "logs.search", version: "read-only", field_text: "D1_ERROR: gone" }),
  }), env);
  assert.equal(search.status, 303);
  const other = await (await start()).fetch(new Request(new URL(search.headers.get("location")!, "https://dovre.example.com"), { headers }), env);
  assert.equal(other.status, 200);
  assert.match(await other.text(), /1 line/);
  assert.match(asked.at(-1)!, /"needle":\{"value":"D1_ERROR: gone"/);
});
