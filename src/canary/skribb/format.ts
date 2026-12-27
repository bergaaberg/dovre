/** Skribb's numbers, times and money as the pack's pages say them. */
const LOCALE = "en-GB";
/** Skribb is run from Norway, and so are its days. */
const ZONE = "Europe/Oslo";
const DAY = 86_400_000;

/** Skribb's times: ISO, or D1's «2026-08-07 12:00:00» (UTC). */
export function timeOf(ts: string | null | undefined): number | null {
  if (!ts) return null;
  const ms = Date.parse(ts.includes("T") || ts.length === 10 ? ts : `${ts.replace(" ", "T")}Z`);
  return Number.isFinite(ms) ? ms : null;
}

export const count = (n: number) => new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 }).format(n);

/** «1 order», «3 orders». */
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

/** A share as a percentage, or a dash with nothing to be a share of. Small shares keep a decimal. */
export function share(part: number, whole: number): string {
  if (!(whole > 0)) return "—";
  const pct = (part / whole) * 100;
  return `${pct > 0 && pct < 10 ? Math.round(pct * 10) / 10 : Math.round(pct)}%`;
}

/** Øre as kroner: whole when it is, else with øre. */
export function kroner(ore: number): string {
  const digits = Math.round(ore) % 100 === 0 ? 0 : 2;
  return `${new Intl.NumberFormat(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(ore / 100)} NOK`;
}

export const signedKroner = (ore: number) => `${ore > 0 ? "+" : ore < 0 ? "−" : ""}${kroner(Math.abs(ore))}`;

export const signedCount = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${count(Math.abs(n))}`;

const fmt = (opts: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat(LOCALE, { timeZone: ZONE, ...opts });
  return (ms: number) => f.format(ms);
};
const dayMonth = fmt({ day: "numeric", month: "short" });
const dayYear = fmt({ day: "numeric", month: "short", year: "numeric" });
const hourMinute = fmt({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export const clock = hourMinute;

/** «27 Dec 10:05», with the year instead of the time once it's most of a year away. */
export function when(ts: string | null | undefined, now: number): string {
  const ms = timeOf(ts);
  if (ms === null) return "—";
  return Math.abs(now - ms) > 300 * DAY ? dayYear(ms) : `${dayMonth(ms)} ${hourMinute(ms)}`;
}

/** «27 Dec», with the year when it's most of a year away. */
export function day(ts: string | null | undefined, now: number): string {
  const ms = timeOf(ts);
  if (ms === null) return "—";
  return Math.abs(now - ms) > 300 * DAY ? dayYear(ms) : dayMonth(ms);
}

export function hours(h: number): string {
  return h < 1 ? "under an hour" : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} d`;
}

export function ago(ts: string | null | undefined, now: number): string {
  const ms = timeOf(ts);
  if (ms === null) return "never";
  const min = Math.max(0, Math.round((now - ms) / 60_000));
  return min < 60 ? `${min} min ago` : `${hours(min / 60)} ago`;
}

/** How long after signup something came: «+40 min», «+3 h». Empty for the signup itself. */
export function since(signup: string | null | undefined, ts: string): string {
  const from = timeOf(signup);
  const to = timeOf(ts);
  if (from === null || to === null || to <= from) return "";
  const min = Math.floor((to - from) / 60_000);
  return min < 60 ? `+${min} min` : min < 48 * 60 ? `+${Math.floor(min / 60)} h` : `+${Math.floor(min / 1440)} d`;
}

export function millis(ms: number): string {
  return ms <= 0 ? "—" : ms < 1000 ? `${Math.round(ms)} ms` : ms < 90_000 ? `${Math.round(ms / 100) / 10} s` : `${Math.round(ms / 60_000)} min`;
}

export function daysUntil(ts: string, now: number): number | null {
  const ms = timeOf(ts);
  return ms === null ? null : Math.round((ms - now) / DAY);
}

/** «2026-11» as «Nov 2026». */
export function monthLabel(month: string, year = true): string {
  const ms = Date.parse(`${month}-15T12:00:00Z`);
  if (!Number.isFinite(ms)) return month;
  return new Intl.DateTimeFormat(LOCALE, { timeZone: ZONE, month: "short", ...(year ? { year: "numeric" } : {}) }).format(ms);
}
