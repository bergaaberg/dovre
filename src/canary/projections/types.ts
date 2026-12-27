import type { IconName } from "../../ui/icons.ts";
import type { Tone } from "../blocks.ts";
import type { CommandEngine } from "../resolve.ts";

export type AttentionKind =
  | "blocked_agent"
  | "pending_decision"
  | "failed_checks"
  | "review_requested"
  | "active_work";

export type AttentionItem = {
  id: string;
  dedupeKey?: string;
  kind: AttentionKind;
  /** What to call it, where the kind's own label (such as "CI failed") would be wrong. */
  label?: string;
  title: string;
  note?: string;
  timestamp: number;
  command?: string;
  /** Lower number ranks earlier within the same AttentionKind. */
  priority?: number;
  icon?: IconName;
  viewer?: string;
};

export type AgendaItem = {
  id: string;
  dedupeKey?: string;
  title: string;
  note?: string;
  dueAt?: number;
  completedAt?: number;
  command?: string;
  icon?: IconName;
  viewer?: string;
};

export type ActivityItem = {
  id: string;
  dedupeKey?: string;
  title: string;
  note?: string;
  timestamp: number;
  command?: string;
  icon?: IconName;
  viewer?: string;
};

export type PackContribution = {
  packId: string;
  packName?: string;
  stale?: boolean;
  staleNote?: string;
  /** When set, all items in this contribution are visible only to this viewer. */
  viewer?: string;
  attention?: AttentionItem[];
  agenda?: AgendaItem[];
  activity?: ActivityItem[];
};

export type ProjectionOptions = {
  now: number;
  timeZone: string;
  /** Authenticated viewer identifier; omit for shared/unscoped projections. */
  viewer?: string;
  /** Max attention rows shown on Now before linking to `needs`. */
  nowLimit?: number;
  /** Optional Rust/Wasm engine for deterministic ranking and deduplication. */
  engine?: CommandEngine;
};

export const ATTENTION_RANK: Record<AttentionKind, number> = {
  blocked_agent: 0,
  pending_decision: 1,
  failed_checks: 2,
  review_requested: 3,
  active_work: 4,
};

export const ATTENTION_TONE: Record<AttentionKind, Tone> = {
  blocked_agent: "bad",
  pending_decision: "warn",
  failed_checks: "bad",
  review_requested: "accent",
  active_work: "ok",
};

export const ATTENTION_LABEL: Record<AttentionKind, string> = {
  blocked_agent: "Blocked",
  pending_decision: "Decision",
  failed_checks: "CI failed",
  review_requested: "Review",
  active_work: "Active",
};
