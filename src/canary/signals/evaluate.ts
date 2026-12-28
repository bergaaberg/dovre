/** Turns what the packs say needs attention into signals, and tells the phones about the ones that are due. */
import type { DeliveryReport, PushPayload } from "../../push.ts";
import { NOTIFY_KINDS, tagFor } from "../notifications.ts";
import { localHour } from "../projections/calendar.ts";
import { ATTENTION_LABEL, ATTENTION_TONE, type PackContribution } from "../projections/types.ts";
import { sanitizeOpsText } from "../text.ts";
import { isDue, type NewSignal, type Signal, type SignalsStore } from "./store.ts";

export type Send = (payload: PushPayload) => Promise<DeliveryReport>;

/** Between these hours only what's red rings. What's amber waits for the morning digest. */
export const QUIET_FROM = 22;
export const QUIET_TO = 7;

export function isQuiet(now: number, timeZone: string): boolean {
  const hour = localHour(now, timeZone);
  return hour >= QUIET_FROM || hour < QUIET_TO;
}

/** Everything a pack flags for everyone. What's one person's own stays out of a list everyone shares. */
function signalsIn(c: PackContribution): NewSignal[] {
  if (c.viewer) return [];
  const sourceName = sanitizeOpsText(c.packName ?? c.packId, 60);
  const seen = new Set<string>();
  return (c.attention ?? []).flatMap((item): NewSignal[] => {
    const key = tagFor(c.packId, item);
    if (item.viewer || !NOTIFY_KINDS.includes(item.kind) || seen.has(key)) return [];
    seen.add(key);
    return [{
      origin: "pack",
      source: c.packId,
      sourceName,
      key,
      tone: ATTENTION_TONE[item.kind] === "bad" ? "bad" : "warn",
      title: sanitizeOpsText(item.title, 200),
      note: sanitizeOpsText([item.label ?? ATTENTION_LABEL[item.kind], item.note].filter(Boolean).join(" · "), 240, ""),
      command: item.command ?? "",
      link: "",
    }];
  });
}

/** Rings for a signal that's due. Answers whether it did. */
export async function tell(store: SignalsStore, s: Signal, send: Send, now: number, timeZone: string): Promise<boolean> {
  if (!isDue(s, now)) return false;
  // Held overnight counts as told, because the morning digest says it.
  if (s.tone === "warn" && isQuiet(now, timeZone)) {
    await store.told(s.id, s.tone);
    return false;
  }
  const report = await send({ title: s.title, body: s.note || s.sourceName, href: `/?q=${encodeURIComponent(`packs signals show ${s.id}`)}`, tag: s.key, tone: s.tone });
  // A delivery that failed everywhere is tried again next time.
  if (report.sent > 0 || report.failed === 0) await store.told(s.id, s.tone);
  return true;
}

export type Evaluation = { standing: number; resolved: number; told: number };

export async function evaluate(store: SignalsStore, contributions: readonly PackContribution[], opts: { send: Send; now: number; timeZone: string }): Promise<Evaluation> {
  const before = (await store.open()).filter((s) => s.origin === "pack");
  const standing = new Set<number>();
  let told = 0;
  for (const c of contributions) {
    for (const found of signalsIn(c)) {
      const s = await store.raise(found);
      standing.add(s.id);
      if (await tell(store, s, opts.send, opts.now, opts.timeZone)) told++;
    }
  }
  // A pack that couldn't be read says nothing about what it flagged earlier: that isn't the same as fine.
  const unread = new Set(contributions.filter((c) => c.stale).map((c) => c.packId));
  let resolved = 0;
  for (const s of before) {
    if (!standing.has(s.id) && !unread.has(s.source) && (await store.resolve(s.id))) resolved++;
  }
  return { standing: standing.size, resolved, told };
}
