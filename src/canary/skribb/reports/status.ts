/**
 * What status.skribb.no says beyond its own measurements (`Ops.status`, ops-status.ts in Skribb):
 * incidents written by hand, and how the suppliers measure. The contract is copied from there.
 */
import type { Area } from "./area.ts";

export type Incident = {
  id: string;
  title: string;
  severity: string;
  components: string[];
  startedAt: string;
  resolvedAt: string | null;
  updates: { at: string; body: string }[];
};
export type Supplier = { id: string; name: string; status: string; url: string };
export type Choice = { id: string; label: string };

export type StatusPage = {
  at: string;
  /** Running first, newest first. Null: Skribb has nowhere to keep them (no STATUS_INCIDENTS). */
  incidents: Area<Incident[]> | null;
  /** What the public page's own probes say; empty when it didn't answer. */
  dependencies: Supplier[];
  severities: Choice[];
  core: Choice[];
  dependencyComponents: Choice[];
  titleMax: number;
  bodyMax: number;
};

const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

export function parseStatusPage(raw: unknown): StatusPage {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (r.ok === false) throw new Error(typeof r.error === "string" ? r.error : "Skribb rejected the request.");
  if (typeof r.at !== "string" || !("incidents" in r)) throw new Error("Skribb answered with something else.");
  return {
    ...(raw as StatusPage),
    dependencies: list(r.dependencies), severities: list(r.severities), core: list(r.core), dependencyComponents: list(r.dependencyComponents),
  };
}
