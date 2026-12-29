/**
 * Signals in D1: what needs a look, one row per thing, kept across copies of the Worker and restarts.
 * A signal stands until what raised it stops. One that comes back within a day is the same signal.
 */
import type { D1 } from "../../db.ts";
import { applyPackMigrations, type PackMigration } from "../persistence.ts";

const DAY_MS = 86_400_000;

export type SignalTone = "warn" | "bad";
/** `pack`: from a pack's attention, and cleared with it. `report`: raised by another Worker, or by hand resolved. */
export type SignalOrigin = "pack" | "report";
export type Signal = {
  id: number;
  origin: SignalOrigin;
  source: string;
  /** What to call where it came from. */
  sourceName: string;
  key: string;
  tone: SignalTone;
  title: string;
  note: string;
  command: string;
  link: string;
  count: number;
  firstSeen: number;
  lastSeen: number;
  resolvedAt: number | null;
  mutedUntil: number | null;
  /** When the phones last heard of it, and as what. */
  toldAt: number | null;
  toldTone: SignalTone | null;
};
export type NewSignal = Pick<Signal, "origin" | "source" | "sourceName" | "key" | "tone" | "title" | "note" | "command" | "link">;
export type Digest = { day: string; title: string; body: string; sentAt: number };

const MIGRATIONS: readonly PackMigration[] = [
  {
    id: "001_items",
    sql: [
      "CREATE TABLE IF NOT EXISTS signals_items (id INTEGER PRIMARY KEY AUTOINCREMENT, origin TEXT NOT NULL, source TEXT NOT NULL, source_name TEXT NOT NULL, dedupe_key TEXT NOT NULL, tone TEXT NOT NULL, title TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', command TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', seen INTEGER NOT NULL DEFAULT 1, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, resolved_at INTEGER, muted_until INTEGER, told_at INTEGER, told_tone TEXT)",
      "CREATE UNIQUE INDEX IF NOT EXISTS signals_items_open ON signals_items (origin, dedupe_key) WHERE resolved_at IS NULL",
      "CREATE INDEX IF NOT EXISTS signals_items_key ON signals_items (origin, dedupe_key, id)",
      "CREATE INDEX IF NOT EXISTS signals_items_resolved ON signals_items (resolved_at)",
    ].join("; "),
  },
  { id: "002_digests", sql: "CREATE TABLE IF NOT EXISTS signals_digests (day TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, sent_at INTEGER NOT NULL)" },
];

type ItemRow = {
  id: number; origin: SignalOrigin; source: string; source_name: string; dedupe_key: string; tone: SignalTone; title: string; note: string;
  command: string; link: string; seen: number; first_seen: number; last_seen: number; resolved_at: number | null; muted_until: number | null;
  told_at: number | null; told_tone: SignalTone | null;
};

const signalOf = (r: ItemRow): Signal => ({
  id: r.id, origin: r.origin, source: r.source, sourceName: r.source_name, key: r.dedupe_key, tone: r.tone, title: r.title, note: r.note,
  command: r.command, link: r.link, count: r.seen, firstSeen: r.first_seen, lastSeen: r.last_seen, resolvedAt: r.resolved_at,
  mutedUntil: r.muted_until, toldAt: r.told_at, toldTone: r.told_tone,
});

export const isMuted = (s: Pick<Signal, "mutedUntil">, now: number) => s.mutedUntil !== null && s.mutedUntil > now;

/** Whether the phones should hear of it: it's new, worse than what they last heard, or a day has gone by. */
export function isDue(s: Signal, now: number): boolean {
  return !isMuted(s, now) && (s.toldAt === null || now - s.toldAt >= DAY_MS || (s.tone === "bad" && s.toldTone === "warn"));
}

export function createSignalsStore(db: D1, now: () => number) {
  // Not a promise: one from a request that has ended never settles. Doing it twice is harmless.
  let ready = false;
  const migrated = async () => {
    if (ready) return;
    await applyPackMigrations(db, "signals", MIGRATIONS, { now });
    ready = true;
  };
  const rows = async (sql: string, ...params: (string | number)[]) => {
    await migrated();
    return (await db.prepare(sql).bind(...params).all<ItemRow>()).results.map(signalOf);
  };
  const changed = async (sql: string, ...params: (string | number | null)[]) => {
    await migrated();
    return (await db.prepare(sql).bind(...params).run()).meta.changes > 0;
  };

  return {
    /** Raises a signal, or notes that one still stands. A report counts each time; a pack's says the same thing every five minutes. */
    async raise(s: NewSignal): Promise<Signal> {
      const at = now();
      const [last] = await rows("SELECT * FROM signals_items WHERE origin = ? AND dedupe_key = ? ORDER BY id DESC LIMIT 1", s.origin, s.key);
      const same = last && (last.resolvedAt === null || at - last.resolvedAt < DAY_MS) ? last : undefined;
      if (same) {
        const again = s.origin === "report" || same.resolvedAt !== null ? 1 : 0;
        const [row] = await rows(
          "UPDATE signals_items SET source = ?, source_name = ?, tone = ?, title = ?, note = ?, command = ?, link = ?, seen = seen + ?, last_seen = ?, resolved_at = NULL WHERE id = ? RETURNING *",
          s.source, s.sourceName, s.tone, s.title, s.note, s.command, s.link, again, at, same.id,
        );
        return row!;
      }
      const [row] = await rows(
        "INSERT INTO signals_items (origin, source, source_name, dedupe_key, tone, title, note, command, link, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *",
        s.origin, s.source, s.sourceName, s.key, s.tone, s.title, s.note, s.command, s.link, at, at,
      );
      return row!;
    },
    open: () => rows("SELECT * FROM signals_items WHERE resolved_at IS NULL ORDER BY CASE tone WHEN 'bad' THEN 0 ELSE 1 END, last_seen DESC, id DESC LIMIT 200"),
    resolved: (limit = 30) => rows("SELECT * FROM signals_items WHERE resolved_at IS NOT NULL ORDER BY resolved_at DESC LIMIT ?", limit),
    get: async (id: number): Promise<Signal | undefined> => (await rows("SELECT * FROM signals_items WHERE id = ?", id))[0],
    /** False when it was already resolved, or never there. */
    resolve: (id: number) => changed("UPDATE signals_items SET resolved_at = ? WHERE id = ? AND resolved_at IS NULL", now(), id),
    resolveReport: (key: string) => changed("UPDATE signals_items SET resolved_at = ? WHERE origin = 'report' AND dedupe_key = ? AND resolved_at IS NULL", now(), key),
    /** Null unmutes. False when the signal isn't open. */
    mute: (id: number, until: number | null) => changed("UPDATE signals_items SET muted_until = ? WHERE id = ? AND resolved_at IS NULL", until, id),
    told: (id: number, tone: SignalTone) => changed("UPDATE signals_items SET told_at = ?, told_tone = ? WHERE id = ?", now(), tone, id),
    /** Claims a day's digest: false when it has gone out, or another copy is sending it. */
    claimDigest: (d: Omit<Digest, "sentAt">) => changed("INSERT OR IGNORE INTO signals_digests (day, title, body, sent_at) VALUES (?, ?, ?, ?)", d.day, d.title, d.body, now()),
    async digests(limit = 7): Promise<Digest[]> {
      await migrated();
      const { results } = await db.prepare("SELECT day, title, body, sent_at AS sentAt FROM signals_digests ORDER BY day DESC LIMIT ?").bind(limit).all<Digest>();
      return results;
    },
  };
}

export type SignalsStore = ReturnType<typeof createSignalsStore>;
