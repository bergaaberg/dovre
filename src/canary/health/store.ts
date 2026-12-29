/**
 * What Health keeps in D1. The latest reading, so that every copy of the Worker shows the same one and
 * only one of them asks Cloudflare at a time, and each app's requests and errors per day.
 */
import type { D1 } from "../../db.ts";
import { applyPackMigrations, type PackMigration } from "../persistence.ts";
import type { Health, Problem, Totals } from "./gather.ts";

const MIGRATIONS: readonly PackMigration[] = [
  { id: "001_state", sql: "CREATE TABLE IF NOT EXISTS health_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)" },
  { id: "002_days", sql: "CREATE TABLE IF NOT EXISTS health_days (day TEXT NOT NULL, app TEXT NOT NULL, requests INTEGER NOT NULL, errors INTEGER NOT NULL, PRIMARY KEY (day, app))" },
];

/** `health` is the last reading that worked, which can be older than `triedAt`. */
export type Latest = { health?: Health; problems: Problem[]; triedAt: number; holdUntil?: number };
export type Day = Totals & { day: string };

export function createHealthStore(db: D1, now: () => number) {
  // Not a promise: one from a request that has ended never settles. Doing it twice is harmless.
  let ready = false;
  const migrated = async () => {
    if (ready) return;
    await applyPackMigrations(db, "health", MIGRATIONS, { now });
    ready = true;
  };

  return {
    async latest(): Promise<Latest | undefined> {
      await migrated();
      const row = await db.prepare("SELECT value FROM health_state WHERE key = 'latest'").first<{ value: string }>();
      try {
        return row ? (JSON.parse(row.value) as Latest) : undefined;
      } catch {
        return undefined;
      }
    },
    async keep(latest: Latest): Promise<void> {
      await db.prepare("INSERT OR REPLACE INTO health_state (key, value) VALUES ('latest', ?)").bind(JSON.stringify(latest)).run();
    },
    /** True when this copy may read Cloudflare now: no other is, or the one that was took too long. */
    async claim(ms: number): Promise<boolean> {
      const res = await db
        .prepare("INSERT INTO health_state (key, value) VALUES ('lease', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE CAST(health_state.value AS INTEGER) <= ?")
        .bind(String(now() + ms), now())
        .run();
      return res.meta.changes > 0;
    },
    async release(): Promise<void> {
      await db.prepare("DELETE FROM health_state WHERE key = 'lease'").run();
    },
    async hasDay(day: string): Promise<boolean> {
      return (await db.prepare("SELECT 1 AS one FROM health_days WHERE day = ? LIMIT 1").bind(day).first()) !== null;
    },
    /** Keeps a day. The first to write it wins. */
    async keepDay(day: string, apps: ReadonlyMap<string, Totals>): Promise<void> {
      const rows = [...apps].map(([app, t]) => db.prepare("INSERT OR IGNORE INTO health_days (day, app, requests, errors) VALUES (?, ?, ?, ?)").bind(day, app, t.requests, t.errors));
      if (rows.length > 0) await db.batch(rows);
    },
    /** The days kept from `from` on, by app, oldest first. A day that isn't there is unknown, not zero. */
    async days(from: string): Promise<Map<string, Day[]>> {
      await migrated();
      const { results } = await db.prepare("SELECT day, app, requests, errors FROM health_days WHERE day >= ? ORDER BY day").bind(from).all<Day & { app: string }>();
      const out = new Map<string, Day[]>();
      for (const { app, ...day } of results) out.set(app, [...(out.get(app) ?? []), day]);
      return out;
    },
  };
}
