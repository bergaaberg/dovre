/**
 * Whether Google shows skribb.no, and who fetches it (`Ops.synlighet`, ops-synlighet.ts in Skribb),
 * copied from there. Search Console runs two to three days behind, and a position is an average
 * weighted by how often the page was shown.
 */
import type { Area } from "./area.ts";
import { answered } from "./epost.ts";

export type SearchRow = { keys: string[]; clicks: number; impressions: number; position: number; path: string | null };
export type Totals = { clicks: number; impressions: number; position: number };

export type Search = {
  /** The marketing site alone. */
  apex: Totals;
  /** The window before, as long. Null when that read failed; missing from an older Skribb. */
  before?: Totals | null;
  apexShare: number;
  nearMiss: SearchRow[];
  queries: SearchRow[];
  pages: SearchRow[];
  hosts: { host: string; impressions: number; clicks: number }[];
  /** With a page asked for: what Google showed it for, and what it was written for. */
  pageQueries: SearchRow[] | null;
  targets?: { query: string; row: Omit<SearchRow, "path"> | null }[] | null;
};

export type Zone = {
  days: number;
  total: number;
  ratio: number;
  ours: number;
  crawlers: { name: string; kind: string; requests: number }[];
  crawlerTotal: number;
  missing: string[];
};

/** Pages an answer engine fetched because a person asked it something, not to train or index. */
export type LiveFetches = { days: number; total: number; pages: number; rows: { host: string; path: string; vendor: string; requests: number; failed: number }[] };
type SignupCount = { total: number; search: number; ai: number; unknown: number };

export type Visibility = {
  at: string;
  days: number;
  drilled: string | null;
  search: Area<Search> | null;
  zone: Area<Zone> | null;
  live?: Area<LiveFetches> | null;
  signups?: Area<SignupCount & { days: number; before: SignupCount }>;
};

export const VISIBILITY_DAYS = ["7", "28", "90"] as const;
export type VisibilityDays = (typeof VISIBILITY_DAYS)[number];
export type VisibilityQuery = { days: VisibilityDays; page?: string };

export const parseVisibility = (raw: unknown): Visibility => answered(raw, "at", "days", "search", "zone") as unknown as Visibility;
