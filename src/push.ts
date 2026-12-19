/**
 * Core Web Push subscriptions and delivery: subscriptions kept in `push_subscriptions`
 * (migrations/0032_push_subscriptions.sql), encrypted per RFC 8291 (`aes128gcm`) and signed with
 * VAPID (RFC 8292). Subscriptions the push service calls gone (410 / 404) are dropped automatically.
 *
 * No ephemeral keys: without `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`, push stays off and the
 * Settings page says so.
 */
import type { D1 } from "./db.ts";
import type { Note } from "./notify.ts";
import { createVapidAuthHeader, encryptPushPayload } from "./push-crypto.ts";

export type PushSubscriptionRow = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  person: string;
  user_agent: string | null;
  created_at: string;
};

export type PushPayload = {
  title: string;
  body: string;
  href?: string;
  tag?: string;
  tone?: string;
};

export type DeliveryReport = {
  sent: number;
  failed: number;
  dropped: number;
  total: number;
  problem?: string;
};

export type Vapid = { publicKey: string; privateKey: string; subject: string };

export type PushEnv = { db: D1; vapid: Vapid | null; fetchFn?: typeof fetch };

export const NO_VAPID = "Web Push isn't set up: VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY aren't set.";

/** Resolve VAPID config from env/bindings, or null when either key is missing. */
export function vapidOf(env: {
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  ALLOWED_EMAILS?: string;
}): Vapid | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  const firstEmail = (env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim())
    .find((e) => e.includes("@"));
  const subject = env.VAPID_SUBJECT?.trim() || (firstEmail ? `mailto:${firstEmail}` : "mailto:dovre@localhost");
  return { publicKey, privateKey, subject };
}

const iso = (ms: number) => new Date(ms).toISOString();
const newId = () => `sub_${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("")}`;
const B64URL = /^[A-Za-z0-9_-]{8,200}$/;
const normPerson = (p: string | undefined) => (p ?? "").trim().toLowerCase().slice(0, 320);

/** Validate a browser-supplied push subscription payload. Returns null on invalid input. */
export function subscriptionInput(body: {
  endpoint?: unknown;
  p256dh?: unknown;
  auth?: unknown;
  userAgent?: unknown;
}): { endpoint: string; p256dh: string; auth: string; userAgent: string | null } | null {
  const { endpoint, p256dh, auth, userAgent } = body;
  if (typeof endpoint !== "string" || endpoint.length > 2048 || typeof p256dh !== "string" || typeof auth !== "string") return null;
  try {
    if (new URL(endpoint).protocol !== "https:") return null;
  } catch {
    return null;
  }
  if (!B64URL.test(p256dh) || !B64URL.test(auth)) return null;
  return { endpoint, p256dh, auth, userAgent: typeof userAgent === "string" ? userAgent.slice(0, 300) : null };
}

/** Save or update a push subscription (one row per endpoint). */
export async function saveSubscription(
  db: D1,
  input: { endpoint: string; p256dh: string; auth: string; person: string; userAgent?: string | null },
  now = Date.now(),
): Promise<PushSubscriptionRow> {
  const person = normPerson(input.person);
  const ua = input.userAgent ?? null;
  const existing = await db.prepare("SELECT * FROM push_subscriptions WHERE endpoint = ?").bind(input.endpoint).first<PushSubscriptionRow>();
  if (existing) {
    await db
      .prepare("UPDATE push_subscriptions SET p256dh = ?, auth = ?, person = ?, user_agent = ? WHERE id = ?")
      .bind(input.p256dh, input.auth, person, ua, existing.id)
      .run();
    return { ...existing, p256dh: input.p256dh, auth: input.auth, person, user_agent: ua };
  }
  const row: PushSubscriptionRow = {
    id: newId(),
    endpoint: input.endpoint,
    p256dh: input.p256dh,
    auth: input.auth,
    person,
    user_agent: ua,
    created_at: iso(now),
  };
  await db
    .prepare("INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, person, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(row.id, row.endpoint, row.p256dh, row.auth, row.person, row.user_agent, row.created_at)
    .run();
  return row;
}

/** Remove a subscription by id or endpoint, scoped to `person` when non-empty. */
export async function removeSubscription(db: D1, idOrEndpoint: string, person?: string): Promise<boolean> {
  const p = normPerson(person);
  const stmt = p
    ? db.prepare("DELETE FROM push_subscriptions WHERE (id = ? OR endpoint = ?) AND person = ?").bind(idOrEndpoint, idOrEndpoint, p)
    : db.prepare("DELETE FROM push_subscriptions WHERE id = ? OR endpoint = ?").bind(idOrEndpoint, idOrEndpoint);
  const res = await stmt.run();
  return (res.meta?.changes ?? 0) > 0;
}

/** List subscriptions, newest first (filtered to `person` when non-empty). */
export async function listSubscriptions(db: D1, person?: string): Promise<PushSubscriptionRow[]> {
  const p = normPerson(person);
  const stmt = p
    ? db.prepare("SELECT * FROM push_subscriptions WHERE person = ? ORDER BY created_at DESC").bind(p)
    : db.prepare("SELECT * FROM push_subscriptions ORDER BY created_at DESC");
  return (await stmt.all<PushSubscriptionRow>()).results;
}

/** Send one push notification to matching subscriptions; 410 Gone / 404 drop the row. Never throws. */
export async function sendPush(
  env: PushEnv,
  payload: PushPayload,
  opts: { person?: string; now?: number } = {},
): Promise<DeliveryReport> {
  const subs = await listSubscriptions(env.db, opts.person);
  if (!env.vapid) return { sent: 0, failed: 0, dropped: 0, total: subs.length, problem: NO_VAPID };
  if (!subs.length) return { sent: 0, failed: 0, dropped: 0, total: 0 };
  const fetcher = env.fetchFn ?? fetch;
  const now = opts.now ?? Date.now();
  const vapid = env.vapid;
  const body = JSON.stringify({
    title: payload.title.slice(0, 120),
    body: payload.body.slice(0, 240),
    href: payload.href ?? "/",
    tag: payload.tag ?? "dovre",
    tone: payload.tone,
  });
  let sent = 0;
  let failed = 0;
  let dropped = 0;
  for (const sub of subs) {
    try {
      const encrypted = await encryptPushPayload({ plaintext: body, uaPublicKey: sub.p256dh, authSecret: sub.auth });
      const { authorization } = await createVapidAuthHeader({
        endpoint: sub.endpoint,
        subject: vapid.subject,
        vapidPrivateKey: vapid.privateKey,
        vapidPublicKey: vapid.publicKey,
        now,
      });
      const res = await fetcher(sub.endpoint, {
        method: "POST",
        headers: {
          TTL: "86400",
          Urgency: payload.tone === "bad" ? "high" : "normal",
          "Content-Type": "application/octet-stream",
          "Content-Encoding": "aes128gcm",
          Authorization: authorization,
        },
        body: encrypted as BodyInit,
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status >= 200 && res.status < 300) sent++;
      else if (res.status === 410 || res.status === 404) {
        await env.db.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(sub.id).run();
        dropped++;
      } else {
        console.error(`push: ${new URL(sub.endpoint).host} answered ${res.status}`);
        failed++;
      }
    } catch (err) {
      console.error("push:", (err as Error)?.message ?? err);
      failed++;
    }
  }
  return { sent, failed, dropped, total: subs.length };
}

/** Deliver ring `Note`s via Web Push to `to.for` (or all subscribers when unset). Never throws. */
export async function pushNotes(
  env: PushEnv,
  notes: Note[],
  to?: { for?: string; shared?: boolean },
  opts: { now?: number } = {},
): Promise<DeliveryReport[]> {
  const reports: DeliveryReport[] = [];
  for (const n of notes) {
    const tone = n.kind === "ci" || n.kind === "pr-red" ? "bad" : "warn";
    reports.push(
      await sendPush(
        env,
        { title: n.title, body: n.body ?? "", href: n.url ?? "/", tag: n.tag, tone },
        { person: to?.for, now: opts.now },
      ).catch((err) => {
        console.error("push:", (err as Error)?.message ?? err);
        return { sent: 0, failed: 1, dropped: 0, total: 0 };
      }),
    );
  }
  return reports;
}
