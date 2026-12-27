import assert from "node:assert/strict";
import { test } from "node:test";
import { recentActions } from "../src/actions/deploys.ts";
import { createWorkspaceApp } from "../src/canary/app.ts";
import { hostedAccessAuth, hostedAccessAuthFromEnv, localTokenAuth } from "../src/canary/auth.ts";
import { createWorkspaceHost } from "../src/canary/host.ts";
import { createNotifier, projectNotifications } from "../src/canary/notifications.ts";
import { catalog } from "../src/canary/model.ts";
import { type Pack, type View } from "../src/canary/pack.ts";
import { createMemoryKv } from "../src/canary/persistence.ts";
import { createShellPrefs } from "../src/canary/prefs.ts";
import type { PackContribution } from "../src/canary/projections.ts";
import { openDb } from "../src/db.ts";
import type { PushPayload } from "../src/push.ts";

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

function scopedPack(id: string, items: PackContribution["attention"]): Pack {
  return {
    id,
    name: "Scoped",
    icon: "alert",
    about: "Viewer-scoped test pack",
    entries: [
      {
        id: "item-1",
        title: "Ping",
        note: "Test item",
        detail: "Detail",
        group: "Items",
        actions: [{ id: "ack", op: "ack", label: "Ack", question: "Acknowledge this item?", writeKind: "canary.ack", version: "v1" }],
      },
    ],
    contributions: { packId: id, packName: "Scoped", attention: items },
  };
}

test("localTokenAuth keeps cookie flow and supports exact PUBLIC_ORIGIN with Secure login cookie", async () => {
  const plain = createWorkspaceApp((routes, q) => routes.find((r) => r === q), "tok");
  assert.equal((await plain.request("http://localhost/")).status, 404);
  assert.equal((await plain.request("https://evil.example/", { headers: { cookie: "dovre_canary=tok" } })).status, 404);
  const login = await plain.request("http://localhost/login?tk=tok");
  assert.equal(login.status, 303);
  assert.match(login.headers.get("set-cookie") ?? "", /dovre_canary=tok/);
  assert.doesNotMatch(login.headers.get("set-cookie") ?? "", /;\s*Secure/i);
  assert.equal((await plain.request("http://localhost/", { headers: { cookie: "dovre_canary=tok" } })).status, 200);

  const auth = localTokenAuth("tok", { publicOrigin: "https://dovre.example.com" });
  const proxied = createWorkspaceApp((routes, q) => routes.find((r) => r === q), auth, catalog(), undefined, {
    handle: async () => ({ ok: true, message: "ok" }),
  });
  assert.equal((await proxied.request("https://other.example/login?tk=tok")).status, 404);
  const secureLogin = await proxied.request("https://dovre.example.com/login?tk=tok");
  assert.equal(secureLogin.status, 303);
  assert.match(secureLogin.headers.get("set-cookie") ?? "", /;\s*Secure/i);
  assert.equal(
    (await proxied.request("https://dovre.example.com/", { headers: { cookie: "dovre_canary=tok" } })).status,
    200,
  );
  // Malformed cookie encoding never throws.
  assert.equal(
    (await proxied.request("https://dovre.example.com/", { headers: { cookie: "dovre_canary=%E0%A4%A" } })).status,
    404,
  );
});

test("hostedAccessAuth fails closed and enforces person-only Access JWT rules", async () => {
  const closed = createWorkspaceApp((routes, q) => routes.find((r) => r === q), hostedAccessAuth(undefined));
  assert.equal((await closed.request("https://dovre.example.com/")).status, 404);

  const envClosed = createWorkspaceApp((routes, q) => routes.find((r) => r === q), hostedAccessAuthFromEnv({}));
  assert.equal((await envClosed.request("https://dovre.example.com/")).status, 404);

  const issuer = "https://team.cloudflareaccess.com";
  const aud = "test-aud";
  const { jwksFetch, sign } = await makeJwtSigner("k1", issuer, aud);
  const auth = hostedAccessAuthFromEnv(
    { CF_ACCESS_TEAM: "team", CF_ACCESS_AUD: aud, ALLOWED_EMAILS: "alice@example.com,bob@example.com" },
    { fetchFn: jwksFetch },
  );
  const app = createWorkspaceApp((routes, q) => routes.find((r) => r === q), auth);

  const aliceJwt = await sign({ email: "Alice@Example.com" });
  const malloryJwt = await sign({ email: "mallory@example.com" });
  const expiredJwt = await sign({ email: "alice@example.com", exp: Math.floor(Date.now() / 1000) - 60 });
  const svcJwt = await sign({ service: "bridge-1", owner: "alice@example.com" });

  assert.equal(
    (await app.request("https://dovre.example.com/", { headers: { "cf-access-jwt-assertion": aliceJwt } })).status,
    200,
  );
  assert.equal(
    (await app.request("https://dovre.example.com/", { headers: { "cf-access-jwt-assertion": malloryJwt } })).status,
    404,
  );
  assert.equal(
    (await app.request("https://dovre.example.com/", { headers: { "cf-access-jwt-assertion": expiredJwt } })).status,
    404,
  );
  assert.equal(
    (await app.request("https://dovre.example.com/", { headers: { "cf-access-jwt-assertion": svcJwt } })).status,
    404,
  );
  assert.equal(
    (await app.request("https://foo.bar.workers.dev/", { headers: { "cf-access-jwt-assertion": aliceJwt } })).status,
    404,
  );
});

test("createWorkspaceApp isolates prefs, host projections, and action actor per viewer", async () => {
  const db = openDb({ path: ":memory:" });
  const prefs = createShellPrefs(createMemoryKv());
  const nowMs = Date.UTC(2026, 11, 27, 10, 0, 0);
  const host = await createWorkspaceHost({
    repos: ["owner/app", "owner/api"],
    owners: "owner",
    checkouts: [
      { repo: "owner/app", cwd: "/tmp/app", label: "app" },
      { repo: "owner/api", cwd: "/tmp/api", label: "api" },
    ],
    now: () => nowMs,
    extraPacks: () => [
      scopedPack("scoped", [
        { id: "shared-1", kind: "failed_checks", title: "Shared build red", timestamp: nowMs },
        { id: "alice-1", kind: "pending_decision", title: "Alice private note", timestamp: nowMs, viewer: "Alice@Example.com" },
        { id: "bob-1", kind: "blocked_agent", title: "Bob private blocker", timestamp: nowMs, viewer: "bob@example.com" },
      ]),
    ],
  });

  const seenViewers: (string | undefined)[] = [];
  const hostedAuth = hostedAccessAuth(async (req) => {
    const email = req.headers.get("x-user");
    return email ? { email } : undefined;
  });
  const hostedApp = createWorkspaceApp(
    (_, q) => q,
    hostedAuth,
    host.current(),
    undefined,
    {
      db: db.DB,
      handle: async (input) => {
        seenViewers.push(input.viewer);
        return { ok: true, message: "acked" };
      },
    },
    host,
    prefs,
  );

  // Per-viewer shell prefs isolation
  assert.equal((await hostedApp.request("https://dovre.example.com/?skin=workbench", { headers: { "x-user": "alice@example.com" } })).status, 200);
  assert.equal((await prefs.get("alice@example.com")).skin, "workbench");
  assert.equal((await prefs.get("bob@example.com")).skin, undefined);

  // Per-viewer host projections on /api/view?q=now
  const aliceNow = (await (await hostedApp.request("https://dovre.example.com/api/view?q=now", { headers: { "x-user": "alice@example.com" } })).json()) as View;
  const bobNow = (await (await hostedApp.request("https://dovre.example.com/api/view?q=now", { headers: { "x-user": "bob@example.com" } })).json()) as View;
  const aliceText = JSON.stringify(aliceNow);
  const bobText = JSON.stringify(bobNow);
  assert.match(aliceText, /Shared build red/);
  assert.match(aliceText, /Alice private note/);
  assert.doesNotMatch(aliceText, /Bob private blocker/);
  assert.match(bobText, /Shared build red/);
  assert.match(bobText, /Bob private blocker/);
  assert.doesNotMatch(bobText, /Alice private note/);

  // Per-viewer action attribution and SQLite actor audit column
  const body = new URLSearchParams({ command: "packs scoped show item-1", actionId: "ack", op: "ack", version: "v1" });
  const hostedAct = await hostedApp.request("https://dovre.example.com/act", {
    method: "POST",
    headers: {
      "x-user": "alice@example.com",
      origin: "https://dovre.example.com",
      "content-type": "application/x-www-form-urlencoded",
    },
    body,
  });
  assert.equal(hostedAct.status, 303);

  // Local mode keeps actor === null while passing viewer === "local"
  const localApp = createWorkspaceApp(
    (_, q) => q,
    "tok",
    host.current(),
    undefined,
    {
      db: db.DB,
      handle: async (input) => {
        seenViewers.push(input.viewer);
        return { ok: true, message: "acked" };
      },
    },
    host,
    prefs,
  );
  const localAct = await localApp.request("http://localhost/act", {
    method: "POST",
    headers: {
      cookie: "dovre_canary=tok",
      origin: "http://localhost",
      "content-type": "application/x-www-form-urlencoded",
    },
    body,
  });
  assert.equal(localAct.status, 303);
  assert.deepEqual(seenViewers, ["alice@example.com", "local"]);

  const logged = await recentActions(db.DB, 10);
  assert.equal(logged[0]!.actor, null);
  assert.equal(logged[1]!.actor, "alice@example.com");
});

test("projectNotifications and createNotifier map, dedupe, and scope alerts", () => {
  const t = 1_700_000_000_000;
  const contributions: PackContribution[] = [
    {
      packId: "agents",
      packName: "Agents",
      attention: [
        { id: "a1", dedupeKey: "dup-1", kind: "failed_checks", title: "Lower rank dup", note: "ci", timestamp: t, command: "packs agents show a1" },
        { id: "a2", dedupeKey: "dup-1", kind: "blocked_agent", title: "Higher rank dup", note: "needs approval", timestamp: t - 10, command: "packs agents show a2" },
        { id: "a3", kind: "review_requested", title: "Review PR", timestamp: t },
        { id: "a4", kind: "active_work", title: "Running job", timestamp: t },
        { id: "a5", kind: "pending_decision", title: "Alice deploy", timestamp: t, viewer: "Alice@Example.com", command: "packs deploys show 9" },
        { id: "a6", kind: "failed_checks", title: "Bob build", timestamp: t, viewer: "bob@example.com" },
      ],
    },
  ];

  const alice = projectNotifications(contributions, { viewer: "alice@example.com" });
  assert.equal(alice.length, 2);
  // Assignable to PushPayload
  const payload: PushPayload = alice[0]!;
  assert.equal(payload.title, "Blocked: Higher rank dup");
  assert.equal(payload.body, "needs approval");
  assert.equal(payload.href, "/?q=packs%20agents%20show%20a2");
  assert.equal(payload.tag, "dup-1");
  assert.equal(payload.tone, "bad");
  assert.equal(alice[1]!.title, "Decision: Alice deploy");
  assert.equal(alice[1]!.tone, "warn");

  assert.equal(projectNotifications(contributions, { viewer: "alice@example.com", seen: new Set(["dup-1"]) }).length, 1);
  assert.equal(projectNotifications(contributions, { viewer: "alice@example.com", limit: 1 }).length, 1);

  const notifier = createNotifier({ viewer: "alice@example.com" });
  assert.deepEqual(notifier.observe(contributions), []);
  assert.deepEqual(notifier.observe(contributions), []);

  const withNew: PackContribution[] = [
    ...contributions,
    {
      packId: "deploys",
      attention: [{ id: "d1", kind: "pending_decision", title: "Prod release", timestamp: t + 1, command: "packs deploys show 1" }],
    },
  ];
  const fresh = notifier.observe(withNew);
  assert.equal(fresh.length, 1);
  assert.equal(fresh[0]!.tag, "deploys:pending_decision:d1");
  assert.deepEqual(notifier.observe(withNew), []);

  // Cleared then returned re-emits
  assert.deepEqual(notifier.observe(contributions), []);
  assert.equal(notifier.observe(withNew).length, 1);
});
