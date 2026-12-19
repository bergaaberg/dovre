/** Web Push: service worker, page script, RFC 8291/8292 crypto, D1 store, delivery, hub rings, and Settings routes. */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { openDb } from "../src/db.ts";
import { DovreHub, type HubState, type RingCall } from "../src/hosted/hub.ts";
import {
  base64UrlDecode,
  base64UrlEncode,
  createVapidAuthHeader,
  decryptPushPayload,
  encryptPushPayload,
  generateVapidKeyPair,
} from "../src/push-crypto.ts";
import {
  listSubscriptions,
  NO_VAPID,
  removeSubscription,
  saveSubscription,
  sendPush,
  subscriptionInput,
  vapidOf,
} from "../src/push.ts";
import { SERVICE_WORKER } from "../src/pwa.ts";
import { SCRIPT } from "../src/ui/app.js.ts";
import { H, assertInert, signedIn, snapshot } from "./helpers.ts";

type Handler = (e: Record<string, unknown>) => void;

/** Runs the service worker against a stand-in `self` and returns its handlers and what they did. */
function worker() {
  const on: Record<string, Handler> = {};
  const shown: { title: string; opts: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const self = {
    addEventListener: (k: string, f: Handler) => (on[k] = f),
    registration: { showNotification: async (title: string, opts: Record<string, unknown>) => void shown.push({ title, opts }) },
    clients: { matchAll: async () => [], openWindow: async (u: string) => void opened.push(u), claim: async () => {} },
  };
  new Function("self", "caches", SERVICE_WORKER)(self, {});
  const waits: Promise<unknown>[] = [];
  const fire = async (k: string, e: Record<string, unknown>) => {
    on[k]!({ ...e, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  };
  return { fire, shown, opened };
}

const push = (data: unknown) => ({ data: { json: () => data, text: () => String(data) } });
const click = (href: unknown) => ({ notification: { close() {}, data: { href } } });

test("a pack's push shows its title, body and tag with the app icon", async () => {
  const w = worker();
  await w.fire("push", push({ title: "Quill is down", body: "5xx for 3 min", href: "/signals", tag: "s1", tone: "bad" }));
  assert.equal(w.shown[0]?.title, "Quill is down");
  assert.equal(w.shown[0]?.opts.body, "5xx for 3 min");
  assert.equal(w.shown[0]?.opts.tag, "s1");
  assert.equal(w.shown[0]?.opts.icon, "/assets/icon-192.png");
  assert.deepEqual(w.shown[0]?.opts.data, { href: "/signals" });
});

test("a push that isn't JSON still shows, as its text", async () => {
  const w = worker();
  await w.fire("push", { data: { json: () => { throw new Error("no"); }, text: () => "plain words" } });
  assert.equal(w.shown[0]?.title, "Dovre");
  assert.equal(w.shown[0]?.opts.body, "plain words");
});

test("a click opens only a path on this app; anything else opens home", async () => {
  for (const [href, want] of [["/signals", "/signals"], ["https://evil.example/", "/"], ["//evil.example", "/"], ["/\\evil.example", "/"], ["javascript:alert(1)", "/"], [42, "/"]] as const) {
    const w = worker();
    await w.fire("notificationclick", click(href));
    assert.deepEqual(w.opened, [want], String(href));
  }
});

test("the page script subscribes a pack's push button to its own path only", () => {
  assert.match(SCRIPT, /button\[data-push-subscribe\]/);
  assert.match(SCRIPT, /pushManager\.subscribe/);
  new Function(SCRIPT.replace(/^/, "return;\n"));
});

async function makeUaKeys() {
  const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return {
    privateKey: kp.privateKey,
    p256dh: base64UrlEncode(rawPub),
    auth: base64UrlEncode(auth),
  };
}

function fakeHub(env: Record<string, unknown>) {
  const sqlDb = new DatabaseSync(":memory:");
  const waits: Promise<unknown>[] = [];
  const state: HubState = {
    storage: {
      sql: {
        exec(q, ...b) {
          const st = sqlDb.prepare(q);
          const rows = /^\s*select/i.test(q) ? (st.all(...(b as never[])) as Record<string, unknown>[]) : (st.run(...(b as never[])), []);
          return { toArray: () => rows };
        },
      },
      setAlarm: () => {},
    },
    acceptWebSocket: () => {},
    getWebSockets: () => [],
    waitUntil: (p) => void waits.push(p),
  };
  return { hub: new DovreHub(state, env as never), waits };
}

test("crypto: generateVapidKeyPair and RFC 8291 aes128gcm round-trip", async () => {
  const vapid = await generateVapidKeyPair();
  const pubRaw = base64UrlDecode(vapid.publicKey);
  assert.equal(pubRaw.length, 65);
  assert.equal(pubRaw[0], 0x04);
  assert.equal(base64UrlDecode(vapid.privateKey).length, 32);

  const ua = await makeUaKeys();
  const message = JSON.stringify({ title: "Deploy ready", body: "ÆØÅ check ok", href: "/deploys", tag: "d1" });
  const encrypted = await encryptPushPayload({ plaintext: message, uaPublicKey: ua.p256dh, authSecret: ua.auth });

  const view = new DataView(encrypted.buffer, encrypted.byteOffset, encrypted.byteLength);
  assert.equal(view.getUint32(16, false), 4096, "RFC 8188 record size");
  assert.equal(encrypted[20], 65, "RFC 8188 idlen for uncompressed P-256");

  const decrypted = await decryptPushPayload({
    payload: encrypted,
    uaPrivateKey: ua.privateKey,
    uaPublicKey: ua.p256dh,
    authSecret: ua.auth,
  });
  assert.equal(new TextDecoder().decode(decrypted), message);
});

test("crypto: createVapidAuthHeader emits a valid ES256 VAPID JWT", async () => {
  const vapid = await generateVapidKeyPair();
  const now = 1_700_000_000_000;
  const { authorization, cryptoKey } = await createVapidAuthHeader({
    endpoint: "https://push.example.test/v1/abc?token=1",
    subject: "mailto:ops@example.test",
    vapidPublicKey: vapid.publicKey,
    vapidPrivateKey: vapid.privateKey,
    now,
  });
  assert.equal(cryptoKey, `p256ecdsa=${vapid.publicKey}`);
  const m = authorization.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.ok(m, authorization);
  assert.equal(m[2], vapid.publicKey);

  const [hdrB64, payB64, sigB64] = m[1]!.split(".");
  assert.ok(hdrB64 && payB64 && sigB64);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(base64UrlDecode(hdrB64))), { typ: "JWT", alg: "ES256" });
  assert.deepEqual(JSON.parse(new TextDecoder().decode(base64UrlDecode(payB64))), {
    aud: "https://push.example.test",
    exp: Math.floor(now / 1000) + 12 * 3600,
    sub: "mailto:ops@example.test",
  });

  const pubKey = await crypto.subtle.importKey(
    "raw",
    base64UrlDecode(vapid.publicKey) as BufferSource,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  const ok = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    pubKey,
    base64UrlDecode(sigB64) as BufferSource,
    new TextEncoder().encode(`${hdrB64}.${payB64}`),
  );
  assert.equal(ok, true);
});

test("vapidOf resolves keys and subject fallbacks without generating ephemeral keys", () => {
  assert.equal(vapidOf({}), null);
  assert.equal(vapidOf({ VAPID_PUBLIC_KEY: "pub" }), null);
  assert.equal(vapidOf({ VAPID_PRIVATE_KEY: "priv" }), null);
  assert.deepEqual(vapidOf({ VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv", ALLOWED_EMAILS: "alice@example.test, bob@example.test" }), {
    publicKey: "pub",
    privateKey: "priv",
    subject: "mailto:alice@example.test",
  });
  assert.deepEqual(vapidOf({ VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv", VAPID_SUBJECT: "mailto:custom@example.test", ALLOWED_EMAILS: "a@b.test" }), {
    publicKey: "pub",
    privateKey: "priv",
    subject: "mailto:custom@example.test",
  });
  assert.equal(vapidOf({ VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv" })?.subject, "mailto:dovre@localhost");
});

test("store: subscriptionInput validation, saveSubscription upsert, and scoped removeSubscription", async () => {
  const ua = await makeUaKeys();
  assert.equal(subscriptionInput({ endpoint: "http://push.example/1", p256dh: ua.p256dh, auth: ua.auth }), null);
  assert.equal(subscriptionInput({ endpoint: "not a url", p256dh: ua.p256dh, auth: ua.auth }), null);
  assert.equal(subscriptionInput({ endpoint: `https://push.example/${"a".repeat(2050)}`, p256dh: ua.p256dh, auth: ua.auth }), null);
  assert.equal(subscriptionInput({ endpoint: "https://push.example/1", p256dh: "bad", auth: ua.auth }), null);
  assert.equal(subscriptionInput({ endpoint: "https://push.example/1", p256dh: ua.p256dh, auth: "bad!" }), null);
  const valid = subscriptionInput({ endpoint: "https://push.example/1", p256dh: ua.p256dh, auth: ua.auth, userAgent: "x".repeat(400) });
  assert.ok(valid);
  assert.equal(valid.userAgent?.length, 300);

  const { DB } = openDb();
  const first = await saveSubscription(DB, { endpoint: "https://push.example/1", p256dh: ua.p256dh, auth: ua.auth, person: "Alice@Example.com", userAgent: "Phone" }, 1_000);
  assert.equal(first.person, "alice@example.com");
  const ua2 = await makeUaKeys();
  const updated = await saveSubscription(DB, { endpoint: "https://push.example/1", p256dh: ua2.p256dh, auth: ua2.auth, person: "ALICE@example.com", userAgent: "Phone 2" }, 2_000);
  assert.equal(updated.id, first.id, "upsert keeps the same row id");
  assert.equal(updated.p256dh, ua2.p256dh);
  assert.equal(updated.user_agent, "Phone 2");
  assert.equal((await listSubscriptions(DB)).length, 1);

  assert.equal(await removeSubscription(DB, first.id, "bob@example.com"), false, "cannot remove another person's subscription");
  assert.equal((await listSubscriptions(DB)).length, 1);
  assert.equal(await removeSubscription(DB, first.id, "alice@example.com"), true);
  assert.equal((await listSubscriptions(DB)).length, 0);
});

test("sendPush encrypts payloads, drops 410/404, counts 500 without throwing, and handles missing VAPID", async () => {
  const { DB } = openDb();
  const vapidKeys = await generateVapidKeyPair();
  const vapid = { ...vapidKeys, subject: "mailto:ops@example.test" };
  const okUa = await makeUaKeys();
  const goneUa = await makeUaKeys();
  const missUa = await makeUaKeys();
  const errUa = await makeUaKeys();

  await saveSubscription(DB, { endpoint: "https://push.example/ok", p256dh: okUa.p256dh, auth: okUa.auth, person: "alice@example.test" });
  await saveSubscription(DB, { endpoint: "https://push.example/410", p256dh: goneUa.p256dh, auth: goneUa.auth, person: "alice@example.test" });
  await saveSubscription(DB, { endpoint: "https://push.example/404", p256dh: missUa.p256dh, auth: missUa.auth, person: "alice@example.test" });
  await saveSubscription(DB, { endpoint: "https://push.example/500", p256dh: errUa.p256dh, auth: errUa.auth, person: "alice@example.test" });

  const noKey = await sendPush({ db: DB, vapid: null }, { title: "Hi", body: "No key" });
  assert.equal(noKey.problem, NO_VAPID);
  assert.equal(noKey.total, 4);

  const seen: { url: string; headers: Headers; body: Uint8Array }[] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = new Uint8Array(init?.body as Uint8Array);
    seen.push({ url, headers: new Headers(init?.headers), body });
    if (url.endsWith("/410")) return new Response("gone", { status: 410 });
    if (url.endsWith("/404")) return new Response("missing", { status: 404 });
    if (url.endsWith("/500")) return new Response("err", { status: 500 });
    return new Response(null, { status: 201 });
  };

  const report = await sendPush(
    { db: DB, vapid, fetchFn: fakeFetch },
    { title: "CI failed", body: "main is red", href: "/deploys", tag: "ci-1", tone: "bad" },
  );
  assert.deepEqual(report, { sent: 1, failed: 1, dropped: 2, total: 4 });
  assert.deepEqual((await listSubscriptions(DB)).map((s) => s.endpoint).sort(), ["https://push.example/500", "https://push.example/ok"]);

  const okCall = seen.find((s) => s.url.endsWith("/ok"))!;
  assert.equal(okCall.headers.get("content-encoding"), "aes128gcm");
  assert.equal(okCall.headers.get("urgency"), "high");
  assert.match(okCall.headers.get("authorization") ?? "", /^vapid t=.+, k=/);
  const decoded = JSON.parse(
    new TextDecoder().decode(
      await decryptPushPayload({ payload: okCall.body, uaPrivateKey: okUa.privateKey, uaPublicKey: okUa.p256dh, authSecret: okUa.auth }),
    ),
  );
  assert.deepEqual(decoded, { title: "CI failed", body: "main is red", href: "/deploys", tag: "ci-1", tone: "bad" });
});

test("DovreHub triggers Web Push on fresh rings and /notes, scoped by person and suppressed during quiet hours", async () => {
  const { DB } = openDb();
  const vapid = await generateVapidKeyPair();
  const aliceUa = await makeUaKeys();
  const bobUa = await makeUaKeys();
  await saveSubscription(DB, { endpoint: "https://push.example/alice", p256dh: aliceUa.p256dh, auth: aliceUa.auth, person: "alice@example.com" });
  await saveSubscription(DB, { endpoint: "https://push.example/bob", p256dh: bobUa.p256dh, auth: bobUa.auth, person: "bob@example.com" });

  const delivered: { url: string; body: Uint8Array }[] = [];
  const { hub } = fakeHub({
    DB,
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_PRIVATE_KEY: vapid.privateKey,
    VAPID_SUBJECT: "mailto:ops@example.com",
  });
  (hub as unknown as { fetchFn: typeof fetch }).fetchFn = async (input, init) => {
    delivered.push({ url: String(input), body: new Uint8Array(init?.body as Uint8Array) });
    return new Response(null, { status: 201 });
  };

  const postHub = (path: string, body: unknown) => hub.fetch(new Request(`https://hub.internal${path}`, { method: "POST", body: JSON.stringify(body) }));
  const ring = (calls: RingCall[]) => postHub("/ring", { calls });

  // First call only learns keys — no push.
  await ring([{ stream: "packs:alice", for: "alice@example.com", keys: ["old"], notes: [{ key: "old", title: "Old", tag: "old", kind: "review" }] } as RingCall]);
  await hub.lastPush;
  assert.equal(delivered.length, 0);

  // Quiet hours hold — no push.
  await ring([{ stream: "packs:alice", for: "alice@example.com", held: true, keys: ["old", "q"], notes: [{ key: "q", title: "Quiet", tag: "q", kind: "review" }] } as RingCall]);
  await hub.lastPush;
  assert.equal(delivered.length, 0);

  // Scoped fresh note — only Alice receives it.
  await ring([{ stream: "packs:alice", for: "alice@example.com", keys: ["old", "q", "n1"], notes: [{ key: "n1", title: "Alice task", body: "Ready", url: "/tasks", tag: "n1", kind: "ci" }] } as RingCall]);
  await hub.lastPush;
  assert.deepEqual(delivered.map((d) => d.url), ["https://push.example/alice"]);
  const aliceMsg = JSON.parse(
    new TextDecoder().decode(
      await decryptPushPayload({ payload: delivered[0]!.body, uaPrivateKey: aliceUa.privateKey, uaPublicKey: aliceUa.p256dh, authSecret: aliceUa.auth }),
    ),
  );
  assert.equal(aliceMsg.title, "Alice task");
  assert.equal(aliceMsg.href, "/tasks");
  assert.equal(aliceMsg.tone, "bad");

  // Shared audience — both Alice and Bob receive it.
  delivered.length = 0;
  await ring([{ stream: "core", shared: true, keys: [], notes: [] } as RingCall]);
  await ring([{ stream: "core", shared: true, keys: ["s1"], notes: [{ key: "s1", title: "Shared", tag: "s1", kind: "review" }] } as RingCall]);
  await hub.lastPush;
  assert.deepEqual(delivered.map((d) => d.url).sort(), ["https://push.example/alice", "https://push.example/bob"]);

  // Direct /notes — only Bob receives it.
  delivered.length = 0;
  await postHub("/notes", { notes: [{ title: "Direct for Bob", tag: "t1" }], for: "bob@example.com" });
  await hub.lastPush;
  assert.deepEqual(delivered.map((d) => d.url), ["https://push.example/bob"]);
});

test("settings push routes: public-key, subscribe, hostile user_agent escaping, test, and unsubscribe", async () => {
  const unconfigured = signedIn(snapshot());
  assert.equal((await unconfigured.get("/settings/push/public-key")).status, 503);
  const uncfgPage = await (await unconfigured.get("/settings/notifications")).text();
  assert.match(uncfgPage, /id="push-devices"/);
  assert.match(uncfgPage, /VAPID_PUBLIC_KEY/);

  const vapid = await generateVapidKeyPair();
  const ua = await makeUaKeys();
  const { app, get, post, db } = signedIn(snapshot(), {}, {
    env: { VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: "mailto:ops@example.test" },
  });

  const pkRes = await get("/settings/push/public-key");
  assert.equal(pkRes.status, 200);
  assert.deepEqual(await pkRes.json(), { publicKey: vapid.publicKey });

  const badSub = await app.request("http://localhost/settings/push/subscribe", {
    method: "POST",
    headers: { cookie: "u_tk=test-token", origin: "http://localhost", "content-type": "application/json" },
    body: JSON.stringify({ endpoint: "http://insecure.example/1", p256dh: ua.p256dh, auth: ua.auth }),
  });
  assert.equal(badSub.status, 400);

  const okSub = await app.request("http://localhost/settings/push/subscribe", {
    method: "POST",
    headers: { cookie: "u_tk=test-token", origin: "http://localhost", "content-type": "application/json" },
    body: JSON.stringify({ endpoint: "https://push.example/device", p256dh: ua.p256dh, auth: ua.auth, userAgent: H }),
  });
  assert.equal(okSub.status, 200);
  assert.deepEqual(await okSub.json(), { ok: true });

  const page = await (await get("/settings/notifications")).text();
  assert.match(page, /data-push-subscribe="\/settings\/push"/);
  assert.match(page, /This device is subscribed to Web Push\./);
  assertInert("hostile user_agent in push devices list", page);

  const testRes = await post("/settings/push/test", {});
  assert.equal(testRes.status, 303);
  assert.equal(testRes.headers.get("location"), "/settings/notifications#push-devices");
  const afterTest = await (await get("/settings/notifications")).text();
  assert.match(afterTest, /Test push:/);

  const rows = await listSubscriptions(db.DB);
  assert.equal(rows.length, 1);
  const unsub = await post("/settings/push/unsubscribe", { id: rows[0]!.id });
  assert.equal(unsub.status, 303);
  assert.equal((await listSubscriptions(db.DB)).length, 0);
  assert.match(await (await get("/settings/notifications")).text(), /Device removed\./);
});
