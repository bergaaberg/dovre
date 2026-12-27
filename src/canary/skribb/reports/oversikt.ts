/**
 * What needs someone now, and whether creators arrive, get out, stay and pay (`Ops.oversikt`).
 * Skribb's answer as its `Ops` entrypoint sends it. Optional fields are missing from an older Skribb.
 */
import type { Area } from "./area.ts";

export type AttentionItem = (
  | { kind: "error-rate"; rate: number }
  | { kind: "failing-job"; job: string; errorCount: number }
  | { kind: "webhook-backlog"; count: number }
  | { kind: "quota-blocked"; count: number }
  | { kind: "disabled-endpoints"; count: number }
  | { kind: "api-stuck"; count: number }
  | { kind: "standing-job"; job: string; means: string; value: number; standingHours: number }
  | { kind: "unread-inbox"; count: number }
  | { kind: "unhandled-errors"; count: number }
  | { kind: "domain"; line: string }
) & { href: string };

export type Headline = { newThisWeek: number; newWeekBefore: number; recentSignups: number; recentLive: number; activeCreators: number };

export type Oversikt = { at: string; attention: Area<AttentionItem[]> | null; growth: Area<Headline>; mrrOre: Area<number> };
