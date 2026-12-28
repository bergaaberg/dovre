/**
 * Project high-priority canary AttentionItems into deduplicated PushPayload-compatible
 * notifications ready for Web Push (`src/push.ts`) or ring delivery (#690).
 */
import type { PushPayload } from "../push.ts";
import type { CommandEngine } from "./resolve.ts";
import {
  ATTENTION_LABEL,
  ATTENTION_RANK,
  ATTENTION_TONE,
  type AttentionItem,
  type AttentionKind,
  type PackContribution,
} from "./projections/types.ts";

export const NOTIFY_KINDS: readonly AttentionKind[] = [
  "blocked_agent",
  "pending_decision",
  "failed_checks",
];

export type WorkspaceNotification = PushPayload & {
  id: string;
  kind: AttentionKind;
  packId: string;
  viewer?: string;
  timestamp: number;
};

export type NotificationOptions = {
  viewer?: string;
  kinds?: readonly AttentionKind[];
  seen?: ReadonlySet<string>;
  limit?: number;
  /** Optional Rust/Wasm engine for deterministic ranking and deduplication. */
  engine?: CommandEngine;
};

type Candidate = {
  tag: string;
  packId: string;
  packName?: string;
  viewer?: string;
  item: AttentionItem;
};

function normViewer(v: string | undefined): string | undefined {
  return v?.trim().toLowerCase() || undefined;
}

function visibleTo(itemViewer: string | undefined, activeViewer: string | undefined): boolean {
  const owner = normViewer(itemViewer);
  if (owner === undefined) return true;
  return activeViewer !== undefined && owner === activeViewer;
}

function compareCandidates(a: Candidate, b: Candidate): number {
  const rankDiff = ATTENTION_RANK[a.item.kind] - ATTENTION_RANK[b.item.kind];
  if (rankDiff !== 0) return rankDiff;
  const prioDiff = (a.item.priority ?? 100) - (b.item.priority ?? 100);
  if (prioDiff !== 0) return prioDiff;
  if (b.item.timestamp !== a.item.timestamp) return b.item.timestamp - a.item.timestamp;
  return a.item.id.localeCompare(b.item.id);
}

/** What makes an item the same one next time. */
export function tagFor(packId: string, item: AttentionItem): string {
  const explicit = item.dedupeKey?.trim();
  return (explicit || `${packId}:${item.kind}:${item.id}`).slice(0, 120);
}

function collectCandidates(
  contributions: readonly PackContribution[],
  opts?: NotificationOptions,
): Candidate[] {
  const activeViewer = normViewer(opts?.viewer);
  const allowedKinds = opts?.kinds ?? NOTIFY_KINDS;
  const ranker = opts?.engine && typeof opts.engine.rank === "function" ? opts.engine : undefined;

  if (ranker) {
    const raw: Candidate[] = [];
    for (const contribution of contributions) {
      if (!visibleTo(contribution.viewer, activeViewer)) continue;
      const scopedContributionViewer = normViewer(contribution.viewer);
      for (const item of contribution.attention ?? []) {
        const owner = normViewer(item.viewer) ?? scopedContributionViewer;
        raw.push({
          tag: tagFor(contribution.packId, item),
          packId: contribution.packId,
          ...(contribution.packName ? { packName: contribution.packName } : {}),
          ...(owner ? { viewer: owner } : {}),
          item,
        });
      }
    }
    return ranker
      .rank(
        raw.map((c) => ({
          id: c.item.id,
          kind: c.item.kind,
          priority: c.item.priority,
          timestamp: c.item.timestamp,
          dedupeKey: c.tag,
          viewer: c.item.viewer,
        })),
        { group: "attention", viewer: activeViewer, allowedKinds },
      )
      .map((r) => raw[r.index]);
  }

  const allowedSet = new Set<AttentionKind>(allowedKinds);
  const best = new Map<string, Candidate>();

  for (const contribution of contributions) {
    if (!visibleTo(contribution.viewer, activeViewer)) continue;
    const scopedContributionViewer = normViewer(contribution.viewer);
    for (const item of contribution.attention ?? []) {
      if (!allowedSet.has(item.kind)) continue;
      if (!visibleTo(item.viewer, activeViewer)) continue;
      const tag = tagFor(contribution.packId, item);
      const candidate: Candidate = {
        tag,
        packId: contribution.packId,
        ...(contribution.packName ? { packName: contribution.packName } : {}),
        ...(normViewer(item.viewer) ?? scopedContributionViewer
          ? { viewer: normViewer(item.viewer) ?? scopedContributionViewer }
          : {}),
        item,
      };
      const prev = best.get(tag);
      if (!prev || compareCandidates(candidate, prev) < 0) best.set(tag, candidate);
    }
  }

  return [...best.values()].sort(compareCandidates);
}

function toNotification(c: Candidate): WorkspaceNotification {
  const href = c.item.command ? `/?q=${encodeURIComponent(c.item.command)}` : "/?q=needs";
  return {
    id: c.item.id,
    kind: c.item.kind,
    packId: c.packId,
    ...(c.viewer ? { viewer: c.viewer } : {}),
    timestamp: c.item.timestamp,
    title: `${c.item.label ?? ATTENTION_LABEL[c.item.kind]}: ${c.item.title}`.slice(0, 120),
    body: (c.item.note?.trim() || c.packName || c.packId).slice(0, 240),
    href,
    tag: c.tag,
    tone: ATTENTION_TONE[c.item.kind],
  };
}

/** Map pack contributions into sorted, deduplicated PushPayload-compatible notifications. */
export function projectNotifications(
  contributions: readonly PackContribution[],
  opts?: NotificationOptions,
): WorkspaceNotification[] {
  const limit = Math.max(1, Math.min(50, opts?.limit ?? 20));
  const seen = opts?.seen;
  return collectCandidates(contributions, opts)
    .filter((c) => !seen?.has(c.tag))
    .slice(0, limit)
    .map(toNotification);
}

/**
 * Stateful notification observer mirroring `src/notify.ts`: the first `observe()` call learns
 * standing tags and returns `[]`; later calls emit only newly appeared alerts.
 */
export function createNotifier(defaults?: Omit<NotificationOptions, "seen">) {
  let seen: Set<string> | undefined;
  return {
    observe(
      contributions: readonly PackContribution[],
      override?: Omit<NotificationOptions, "seen">,
    ): WorkspaceNotification[] {
      const merged = { ...defaults, ...override };
      const candidates = collectCandidates(contributions, merged);
      const limit = Math.max(1, Math.min(50, merged.limit ?? 20));
      const fresh = seen
        ? candidates.filter((c) => !seen!.has(c.tag)).slice(0, limit).map(toNotification)
        : [];
      seen = new Set(candidates.map((c) => c.tag));
      return fresh;
    },
  };
}
