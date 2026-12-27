/**
 * Skribb's two AI features, the assistant and moving a website in (`Ops.ki`, ops-ki.ts in Skribb),
 * and the image briefs its autocontent posts wait for (`Ops.autocontentMedia`,
 * ops-autocontent-media.ts). The contracts are copied from there.
 */
import type { Area } from "./area.ts";
import { answered } from "./epost.ts";

export type Switch = { mode: string; dailyBudgetUsd: number; blocked: string | null };
export type Move = {
  id: string;
  domain: string;
  status: string;
  createdAt: string;
  stoppedBecause: string | null;
  pages: number;
  failed: { slug: string; why: string[] }[];
  calls: number;
  refused: number;
  outputTokens: number;
  usd: number;
};
export type Ai = {
  at: string;
  assistant: Switch & { spentTodayUsd: Area<number> };
  siteMove: Switch & { moves: Area<{ spentTodayUsd: number; movesLastWeek: number; stoppedLastWeek: number; recent: Move[] }> };
};

export type Brief = {
  id: string;
  handle: string;
  slug: string;
  title: string;
  postType: string | null;
  prompt: string;
  altText: string;
  aspect: string;
  filename: string;
  status: string;
  /** 1: the post is a finished draft, unpublished until its image exists. */
  hold: number;
  releaseMode: string | null;
  scheduledFor: string | null;
  releasedAt: string | null;
  createdAt: string;
  attachedAt: string | null;
  /** Null when the handle no longer has a publication. */
  pubTitle: string | null;
};

export const BRIEF_LISTS = [
  { id: "pending", label: "Waiting" },
  { id: "attached", label: "Attached" },
  { id: "skipped", label: "Skipped" },
  { id: "all", label: "All" },
] as const;
export type BriefList = (typeof BRIEF_LISTS)[number]["id"];

export type Briefs = {
  at: string;
  status: BriefList;
  counts: Area<{ pending: number; attached: number; skipped: number; total: number }>;
  /** Held first, then newest; at most `limit`. */
  items: Area<Brief[]>;
  limit: number;
};

export const parseAi = (raw: unknown): Ai => answered(raw, "at", "assistant", "siteMove") as unknown as Ai;
export const parseBriefs = (raw: unknown): Briefs => answered(raw, "at", "counts", "items") as unknown as Briefs;
