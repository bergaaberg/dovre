/** The morning digest: one push at seven with what stands, what couldn't be read and how many tasks are open. */
import type { PackContribution } from "../projections.ts";
import { localDayKey, localHour } from "../projections/calendar.ts";
import { sanitizeOpsText } from "../text.ts";
import { QUIET_TO, type Send } from "./evaluate.ts";
import { isMuted, type Signal, type SignalsStore } from "./store.ts";

export type DigestInput = {
  signals: readonly Signal[];
  contributions: readonly PackContribution[];
  /** Undefined when they couldn't be read, or there are none to read. */
  openTasks?: number;
  now: number;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function digestOf({ signals, contributions, openTasks, now }: DigestInput): { title: string; body: string; tone: "ok" | "warn" | "bad" } {
  const open = signals.filter((s) => !isMuted(s, now));
  const unread = contributions.filter((c) => c.stale).map((c) => sanitizeOpsText(c.packName ?? c.packId, 40));
  const more = open.length - 2;
  const body = [
    ...open.slice(0, 2).map((s) => `${sanitizeOpsText(s.title, 80).replace(/\.$/, "")}.`),
    ...(more > 0 ? [`${more} more.`] : []),
    ...(unread.length > 0 ? [`Couldn't read ${unread.join(", ")}.`] : []),
    ...(openTasks === undefined ? [] : [openTasks === 0 ? "No open tasks." : `${plural(openTasks, "open task")}.`]),
  ].join(" ");
  const title = open.length > 0 ? `Good morning: ${plural(open.length, "signal")} open` : unread.length > 0 ? "Good morning: not everything could be read" : "Good morning: all clear";
  return { title, body: body || "Nothing needs you.", tone: open.some((s) => s.tone === "bad") ? "bad" : open.length + unread.length > 0 ? "warn" : "ok" };
}

/** Sends today's digest once, from seven until eight. */
export async function morningDigest(store: SignalsStore, read: () => Promise<Omit<DigestInput, "now">>, send: Send, now: number, timeZone: string): Promise<boolean> {
  if (localHour(now, timeZone) !== QUIET_TO) return false;
  const day = localDayKey(now, timeZone);
  if ((await store.digests(1))[0]?.day === day) return false;
  const { title, body, tone } = digestOf({ ...(await read()), now });
  if (!(await store.claimDigest({ day, title, body }))) return false;
  await send({ title, body, href: "/?q=packs+signals", tag: "morning-digest", tone });
  return true;
}
