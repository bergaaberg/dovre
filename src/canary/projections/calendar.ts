/**
 * Timezone-aware local calendar helpers for Today projections (#645).
 * Distinguishes local calendar day boundaries (including 23h/25h DST days)
 * from a rolling 24-hour window.
 */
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
