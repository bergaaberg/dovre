/**
 * Skribb's reports: one per read method on its `Ops` entrypoint. A report that failed says so and
 * never turns into zeros; one that worked before keeps its last answer with the newer failure on it.
 */
import type { Domener } from "./reports/domener.ts";
import type { Helse } from "./reports/helse.ts";
import type { Inntekt } from "./reports/inntekt.ts";
import type { Oversikt } from "./reports/oversikt.ts";
import type { Skribenter } from "./reports/skribenter.ts";
import type { Vekst } from "./reports/vekst.ts";

export type SkribbReports = {
  oversikt: Oversikt;
  helse: Helse;
  skribenter: Skribenter;
  inntekt: Inntekt;
  vekst: Vekst;
  domener: Domener;
};
export type ReportName = keyof SkribbReports;

/** Each report, what a page calls it, and what it's asked for. */
export const REPORTS: Readonly<Record<ReportName, { label: string; ask: Readonly<Record<string, unknown>> }>> = {
  oversikt: { label: "Needs you", ask: {} },
  helse: { label: "Health", ask: { hours: 24, probe: false } },
  skribenter: { label: "Accounts", ask: {} },
  inntekt: { label: "Revenue", ask: { hours: 720 } },
  vekst: { label: "Growth", ask: {} },
  domener: { label: "Domains", ask: { days: 30 } },
};
export const REPORT_NAMES = Object.keys(REPORTS) as ReportName[];

/** Growth is about a dozen analytics queries, so a good answer stands for a quarter of an hour. */
export const GROWTH_KEPT_MS = 15 * 60_000;

/** A report as last read. With both `data` and `error`, the data is from before the failure. */
export type Read<T> = { data: T; at: number; error?: string } | { data?: undefined; error: string };

export type SkribbSnapshot = {
  generatedAt: string;
  reports: { [K in ReportName]: Read<SkribbReports[K]> };
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The reports in a service answer, each checked on its own; a missing one is a failed one. */
export function parseSnapshot(raw: unknown, now: number): SkribbSnapshot {
  if (!isObj(raw) || typeof raw.generatedAt !== "string" || !isObj(raw.reports)) {
    throw new Error("Invalid Skribb snapshot payload.");
  }
  const reports = raw.reports;
  const read = (name: ReportName): Read<unknown> => {
    const r = reports[name];
    if (isObj(r) && isObj(r.data) && typeof r.data.at === "string") {
      const at = Date.parse(r.data.at);
      return { data: r.data, at: Number.isFinite(at) ? at : now };
    }
    return { error: isObj(r) && typeof r.error === "string" ? r.error.slice(0, 300) : "Skribb sent nothing for this report." };
  };
  return {
    generatedAt: raw.generatedAt,
    reports: Object.fromEntries(REPORT_NAMES.map((n) => [n, read(n)])) as SkribbSnapshot["reports"],
  };
}

/** Reports that needn't be asked again yet. */
export function stillFresh(kept: SkribbSnapshot | undefined, now: number): ReportName[] {
  const growth = kept?.reports.vekst;
  return growth?.data && !growth.error && now - growth.at < GROWTH_KEPT_MS ? ["vekst"] : [];
}

/** The new reports, with the last good answer standing in for each one skipped or failed. */
export function withKept(next: SkribbSnapshot, kept: SkribbSnapshot | undefined, skipped: readonly ReportName[]): SkribbSnapshot {
  if (!kept) return next;
  const merge = (name: ReportName): Read<unknown> => {
    const now: Read<unknown> = next.reports[name];
    const before: Read<unknown> = kept.reports[name];
    if (skipped.includes(name)) return before;
    return now.data === undefined && before.data !== undefined ? { ...before, error: now.error } : now;
  };
  return { ...next, reports: Object.fromEntries(REPORT_NAMES.map((n) => [n, merge(n)])) as SkribbSnapshot["reports"] };
}
