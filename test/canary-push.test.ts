import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkspaceApp } from "../src/canary/app.ts";
import type { AuthAdapter } from "../src/canary/auth.ts";
import { deviceName } from "../src/canary/push/device.ts";
import { openDb } from "../src/db.ts";
import type { Vapid } from "../src/push.ts";
import { generateVapidKeyPair } from "../src/push-crypto.ts";

const ORIGIN = "https://dovre.example.com";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1";

/** Signs in whoever `x-as` names. */
const auth: AuthAdapter = {
  mode: "hosted",
  authenticate: async (request) => (request.headers.has("x-as") ? { kind: "allow", viewer: request.headers.get("x-as")!, mode: "hosted" } : { kind: "deny", status: 404 }),
};

async function setup(vapid?: Vapid | null) {
  const { DB: db } = openDb({ path: ":memory:" });
  const keys = vapid === undefined ? { ...(await generateVapidKeyPair()), subject: "mailto:ops@example.com" } : vapid;
  const pushed: string[] = [];
  const fetchFn: typeof fetch = async (url) => (pushed.push(String(url)), new Response(null, { status: 201 }));
  const app = createWorkspaceApp(() => undefined, auth, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { db, vapid: keys, fetchFn });
  const get = (path: string, as = "a@example.com") => app.request(ORIGIN + path, { headers: as ? { "x-as": as } : {} });
  const post = (path: string, body: unknown, { as = "a@example.com", origin = ORIGIN } = {}) =>
    app.request(ORIGIN + path, { method: "POST", headers: { "x-as": as, origin, "content-type": "application/json", "user-agent": IPHONE }, body: JSON.stringify(body) });
  const devices = async (as?: string) => ((await (await get("/push", as)).json()) as { devices: { id: string; name: string }[] }).devices;
  return { get, post, devices, pushed, keys };
}

/** A subscription as a browser makes one: a real P-256 key, which the payload is encrypted to. */
async function subscription(endpoint: string) {
  const { publicKey } = await generateVapidKeyPair();
  return { endpoint, p256dh: publicKey, auth: "AAAAAAAAAAAAAAAAAAAAAA" };
}

test("a phone can keep Dovre as an app, once signed in", async () => {
  const { get } = await setup();
  for (const [path, type] of [["/manifest.webmanifest", "application/manifest+json"], ["/sw.js", "text/javascript"], ["/assets/icon-192.png", "image/png"]] as const) {
    const res = await get(path);
    assert.equal(res.status, 200, path);
    assert.ok(res.headers.get("content-type")!.startsWith(type), path);
    assert.equal((await get(path, "")).status, 404, path);
  }
  const sw = await (await get("/sw.js")).text();
  assert.doesNotThrow(() => new Function(sw));
  assert.match(sw, /notificationclick/);
  const icon = new Uint8Array(await (await get("/assets/icon-192.png")).arrayBuffer());
  assert.deepEqual([...icon.slice(1, 4)], [...Buffer.from("PNG")]);
  assert.match(await (await get("/")).text(), /<link rel="manifest" href="\/manifest.webmanifest" crossorigin="use-credentials">/);
});

test("a person sees, tests and removes only their own devices", async () => {
  const { post, devices, pushed } = await setup();
  assert.equal((await post("/push/subscribe", await subscription("https://push.example.com/a"))).status, 200);
  assert.equal((await post("/push/subscribe", await subscription("https://push.example.com/b"), { as: "b@example.com" })).status, 200);
  const [mine] = await devices();
  assert.equal(mine!.name, "Safari on iPhone");
  assert.equal((await devices()).length, 1);

  const sent = await post("/push/test", {});
  assert.deepEqual([sent.status, await sent.json()], [200, { message: "Sent to 1 of 1 device." }]);
  assert.deepEqual(pushed, ["https://push.example.com/a"]);

  assert.equal((await post("/push/remove", { id: mine!.id }, { as: "b@example.com" })).status, 404);
  assert.equal((await devices()).length, 1);
  assert.equal((await post("/push/remove", { id: mine!.id })).status, 200);
  assert.deepEqual([(await devices()).length, (await devices("b@example.com")).length], [0, 1]);
});

test("another site, a bad subscription and missing keys are refused", async () => {
  const { post, get, devices } = await setup();
  const good = await subscription("https://push.example.com/a");
  assert.equal((await post("/push/subscribe", good, { origin: "https://evil.example.com" })).status, 403);
  assert.equal((await post("/push/subscribe", { ...good, endpoint: "http://push.example.com/a" })).status, 400);
  assert.equal((await post("/push/subscribe", "null")).status, 400);
  assert.equal((await post("/push/remove", { id: "' OR 1=1" })).status, 400);
  assert.equal((await post("/push/other", {})).status, 404);
  assert.deepEqual(await devices(), []);
  assert.equal((await get("/push", "")).status, 404);

  const off = await setup(null);
  assert.equal((await off.post("/push/subscribe", good)).status, 503);
  assert.match(((await (await off.get("/push")).json()) as { problem: string }).problem, /isn't set up/);
});

test("devices are named after their browser", () => {
  assert.equal(deviceName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/150.0.0.0 Safari/537.36 Edg/150.0"), "Edge on Mac");
  assert.equal(deviceName("Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/150.0.0.0 Mobile Safari/537.36"), "Chrome on Android");
  assert.equal(deviceName(null), "Unknown device");
});
