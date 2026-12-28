/**
 * Health, a pack an instance adds with its own apps: `packs: [health({ apps: [...] })]`. One copy of the
 * Worker reads Cloudflare every five minutes and shares what it read with the others through D1.
 */
import type { D1 } from "../db.ts";
import type { InstancePackFactory } from "./instance.ts";
import { DAY_MS, gather, totals, type WatchedApp, watchedApps } from "./health/gather.ts";
import { healthPack, type HealthInput } from "./health/project.ts";
import { createHealthStore, type Latest } from "./health/store.ts";
import { addDays, localDayKey, localDayStart, localHour } from "./projections/calendar.ts";

export type { WatchedApp };

const FRESH_MS = 5 * 60_000;
/** How long after Cloudflare's "slow down" before anyone asks again. */
const HOLD_MS = 15 * 60_000;
const LEASE_MS = 60_000;
const DAYS = 14;

export function health(opts: { apps: readonly WatchedApp[]; fetchFn?: typeof fetch }): InstancePackFactory {
  const apps = watchedApps(opts.apps);
  return ({ env, now }) => {
    const text = (key: string) => (typeof env[key] === "string" ? (env[key] as string).trim() : "");
    const db = env.DB as D1 | undefined;
    const api = { account: text("CF_ACCOUNT_ID"), token: text("CF_API_TOKEN"), fetchFn: opts.fetchFn };
    const timeZone = text("TZ_NAME") || "UTC";
    const missing = [!db && "the DB database", !api.account && "CF_ACCOUNT_ID", !api.token && "CF_API_TOKEN"].filter(Boolean);
    const setup = missing.length > 0 ? `Health needs ${missing.join(" and ")}.` : undefined;
    const store = db && !setup ? createHealthStore(db, now) : undefined;

    let latest: Latest | undefined;
    let days: HealthInput["days"] = new Map();
    let started = false;

    /** Yesterday, midnight to midnight, once Cloudflare's numbers for it have settled. */
    async function keepYesterday(): Promise<void> {
      const today = localDayKey(now(), timeZone);
      const day = addDays(today, -1);
      if (localHour(now(), timeZone) < 1 || (await store!.hasDay(day))) return;
      await store!.keepDay(day, await totals(api, apps, localDayStart(day, timeZone), localDayStart(today, timeZone)));
    }

    async function read(): Promise<void> {
      const at = now();
      const { health: fresh, problems, limited } = await gather(api, apps, env, at);
      const last = fresh ?? latest?.health;
      latest = { problems, triedAt: at, ...(last ? { health: last } : {}), ...(limited ? { holdUntil: at + HOLD_MS } : {}) };
      await store!.keep(latest);
      if (!limited) await keepYesterday().catch((err) => console.error("Health couldn't keep yesterday:", err));
    }

    return {
      id: "health",
      async refresh() {
        if (!store) return;
        latest = (await store.latest()) ?? latest;
        // The first page never waits for Cloudflare when another copy has already read it.
        const showFirst = !started && latest;
        started = true;
        const due = !latest || (now() - latest.triedAt >= FRESH_MS && now() >= (latest.holdUntil ?? 0));
        if (!showFirst && due && (await store.claim(LEASE_MS))) {
          try {
            await read();
          } finally {
            await store.release();
          }
        }
        days = await store.days(localDayKey(now() - DAYS * DAY_MS, timeZone));
      },
      pack: () => healthPack({ setup, latest, days, now: now(), timeZone }),
    };
  };
}
