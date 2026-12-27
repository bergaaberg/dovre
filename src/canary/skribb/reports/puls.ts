/**
 * What's moving on skribb.no right now, row by row (`Ops.puls`, ops-puls.ts in Skribb), copied from
 * there. Rows, never people: Skribb keeps no visitor ID, so two rows may or may not be one person.
 */
import type { Area } from "./area.ts";
import { answered } from "./epost.ts";

export type Visit = { at: string; path: string; group: string; prev: string; source: string; host: string; device: string; n: number };
export type WizardRow = { at: string; door: string; step: string; detail: string; place: string; n: number };
export type HubView = { at: string; section: string; product: string; n: number };
export type AccountEvent = { at: string; kind: "signup" | "trial" };

export type Live = {
  at: string;
  minutes: number;
  include: "external" | "all";
  configured: boolean;
  /** The most rows Skribb sends of each kind, newest first. */
  limit: number;
  visits: Area<Visit[]> | null;
  wizard: Area<WizardRow[]> | null;
  hub: Area<HubView[]> | null;
  accounts: Area<AccountEvent[]>;
  today: {
    since: string;
    visits: Area<{ groups: Record<string, { views: number; entries: number }>; sources: Record<string, number> }> | null;
    wizard: Area<{ door: string; step: string; n: number }[]> | null;
    hub: Area<number> | null;
  };
};
export type LiveQuery = { minutes: 60 | 180; include: Live["include"] };

export const parseLive = (raw: unknown): Live => answered(raw, "at", "minutes", "accounts", "today") as unknown as Live;
