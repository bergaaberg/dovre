/**
 * Timezone-aware local calendar helpers for Today projections (#645).
 * Distinguishes local calendar day boundaries (including 23h/25h DST days)
 * from a rolling 24-hour window.
 */
import { dtf } from "../../when.ts";

const formatters = new Map<string, Intl.DateTimeFormat>();

function dayFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    formatters.set(timeZone, fmt);
  }
  return fmt;
}

/** Return the local calendar date string `YYYY-MM-DD` in `timeZone`. */
export function localDayKey(ms: number, timeZone: string): string {
  const parts = dayFormatter(timeZone).formatToParts(new Date(ms));
  const y = parts.find((p) => p.type === "year")?.value ?? "0000";
  const m = parts.find((p) => p.type === "month")?.value ?? "00";
  const d = parts.find((p) => p.type === "day")?.value ?? "00";
  return `${y}-${m}-${d}`;
}

export function isSameLocalDay(a: number, b: number, timeZone: string): boolean {
  return localDayKey(a, timeZone) === localDayKey(b, timeZone);
}

/** True when `ts` falls in the rolling `[now - 24h, now]` window. */
export function isWithinRolling24h(ts: number, now: number): boolean {
  return ts <= now && now - ts <= 86_400_000;
}

export type DueBucket = "overdue" | "today" | "upcoming" | "unscheduled";

export function classifyDueBucket(
  dueAt: number | undefined,
  now: number,
  timeZone: string,
): DueBucket {
  if (dueAt === undefined || !Number.isFinite(dueAt)) return "unscheduled";
  const dueDay = localDayKey(dueAt, timeZone);
  const todayDay = localDayKey(now, timeZone);
  if (dueDay < todayDay) return "overdue";
  if (dueDay === todayDay) return "today";
  return "upcoming";
}

/** The hour of the day in `timeZone`, 0 to 23. */
export function localHour(ms: number, timeZone: string): number {
  return Number(dtf("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(ms));
}

/** A `YYYY-MM-DD` moved by whole days. */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** When a `YYYY-MM-DD` starts in `timeZone`: midnight, or the first moment after it where clocks skip midnight. */
export function localDayStart(day: string, timeZone: string): number {
  // Every zone is within 14 hours of UTC, and their offsets are whole quarters of an hour.
  const QUARTER = 900_000;
  const from = Date.parse(`${day}T00:00:00Z`) - 14 * 3_600_000;
  let lo = 0;
  let hi = (28 * 3_600_000) / QUARTER;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (localDayKey(from + mid * QUARTER, timeZone) >= day) hi = mid;
    else lo = mid + 1;
  }
  return from + lo * QUARTER;
}
