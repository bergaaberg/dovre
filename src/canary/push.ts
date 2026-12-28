/** Phone notifications in 2.0: what makes Dovre an app a phone can keep, and a person's own devices. */
import type { Context, Hono } from "hono";
import { logAction } from "../actions/deploys.ts";
import type { D1 } from "../db.ts";
import { PUSH_WORKER } from "../push-worker.ts";
import { listSubscriptions, NO_VAPID, removeSubscription, saveSubscription, sendPush, subscriptionInput, type Vapid } from "../push.ts";
import { strictOrigin } from "../strict.ts";
import type { AppVariables } from "./app.ts";
import { ICON_PNG_BASE64 } from "./push/icon.ts";
import { deviceName } from "./push/device.ts";

export type PushConfig = { db: D1; vapid: Vapid | null; fetchFn?: typeof fetch };

const ICON = "/assets/icon-192.png";
const MANIFEST = JSON.stringify({
  name: "Dovre",
  short_name: "Dovre",
  id: "/",
  start_url: "/",
  scope: "/",
  display: "standalone",
  background_color: "#0a1117",
  theme_color: "#0e1922",
  icons: [{ src: ICON, sizes: "192x192", type: "image/png" }],
});
const SERVICE_WORKER = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
${PUSH_WORKER}`;

export const isPushPost = (path: string) => /^\/push\/(?:subscribe|remove|test)$/.test(path);

/** Everything here is behind the app's own sign-in, and a person only ever sees and changes their own devices. */
export function attachPush(app: Hono<{ Variables: AppVariables }>, { db, vapid, fetchFn }: PushConfig): void {
  const icon = Uint8Array.from(atob(ICON_PNG_BASE64), (ch) => ch.charCodeAt(0));
  app.get("/manifest.webmanifest", (c) => c.body(MANIFEST, 200, { "Content-Type": "application/manifest+json" }));
  app.get("/sw.js", (c) => c.body(SERVICE_WORKER, 200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" }));
  app.get(ICON, (c) => c.body(icon, 200, { "Content-Type": "image/png", "Cache-Control": "private, max-age=86400" }));

  const audit = (kind: string, target: string, ok: boolean, detail?: string, error?: string) =>
    logAction(db, { kind, target, ok, ...(detail ? { detail } : {}), ...(error ? { error } : {}) }).catch(() => {});
  const bodyOf = async (c: Context): Promise<Record<string, unknown>> => {
    const body: unknown = c.req.header("content-type")?.toLowerCase().startsWith("application/json") ? await c.req.json().catch(() => null) : null;
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  };

  app.get("/push", async (c) => {
    // `listSubscriptions` reads no person as everyone.
    const person = c.get("viewer");
    const devices = person ? await listSubscriptions(db, person) : [];
    return c.json({
      ...(vapid ? { publicKey: vapid.publicKey } : { problem: NO_VAPID }),
      devices: devices.map((d) => ({ id: d.id, endpoint: d.endpoint, name: deviceName(d.user_agent), since: d.created_at.slice(0, 10) })),
    });
  });
  app.use("/push/*", strictOrigin, async (c, next) => {
    if (!c.get("viewer")) return c.json({ message: "Nobody is signed in." }, 403);
    await next();
  });
  app.post("/push/subscribe", async (c) => {
    const input = subscriptionInput(await bodyOf(c));
    if (!vapid) return c.json({ message: NO_VAPID }, 503);
    if (!input) return c.json({ message: "This browser's subscription can't be used." }, 400);
    const row = await saveSubscription(db, { ...input, person: c.get("viewer"), userAgent: c.req.header("user-agent")?.slice(0, 300) ?? null });
    await audit("push-subscribe", `push/${row.id}`, true, new URL(input.endpoint).host);
    return c.json({ message: "This device gets notifications now." });
  });
  app.post("/push/remove", async (c) => {
    const { id } = await bodyOf(c);
    if (typeof id !== "string" || !/^sub_[a-f0-9]{12}$/.test(id)) return c.json({ message: "Unknown device." }, 400);
    const removed = await removeSubscription(db, id, c.get("viewer"));
    await audit("push-unsubscribe", `push/${id}`, removed, undefined, removed ? undefined : "not subscribed");
    return removed ? c.json({ message: "Device removed." }) : c.json({ message: "That device wasn't subscribed." }, 404);
  });
  app.post("/push/test", async (c) => {
    const report = await sendPush(
      { db, vapid, fetchFn },
      { title: "Dovre test", body: "Notifications reach this device.", href: "/?q=packs%20signals%20tab%20phone", tag: "test", tone: "ok" },
      { person: c.get("viewer") },
    );
    const ok = report.sent > 0;
    const said = `Sent to ${report.sent} of ${report.total} device${report.total === 1 ? "" : "s"}.`;
    await audit("push-test", "push", ok, said, ok ? undefined : (report.problem ?? "not delivered"));
    return c.json({ message: report.problem ?? said }, ok ? 200 : 502);
  });
}
