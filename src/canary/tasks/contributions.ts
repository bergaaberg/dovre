/**
 * Shared `Now` / `Today` / `Needs` contributions for the canary Tasks pilot (#666).
 * Strictly excludes private tasks so they never leak into shared feeds or counts.
 */
import type { ActivityItem, AttentionItem, PackContribution } from "../projections.ts";
import { localDayKey } from "../projections/calendar.ts";
import {
  STAGE_LABEL,
  isOpenTask,
  sanitizeTaskText,
  stageOfTask,
  taskLabel,
  type TaskRecord,
  type TaskRunRecord,
} from "./model.ts";

export function tasksContributions(input: {
  tasks: readonly TaskRecord[];
  runs?: readonly TaskRunRecord[];
  blockedIds?: ReadonlySet<number>;
  now?: number;
  /** Whose day it is that decides what's overdue. */
  timeZone?: string;
  stale?: boolean;
  error?: string | null;
}): PackContribution {
  const now = input.now ?? Date.now();
  const todayIso = localDayKey(now, input.timeZone ?? "UTC");
  const blockedIds = input.blockedIds ?? new Set<number>();
  const shared = input.tasks.filter((t) => !t.private);
  const sharedIds = new Set(shared.map((t) => t.id));
  const runMap = new Map<number, TaskRunRecord>();
  for (const r of input.runs ?? []) if (sharedIds.has(r.taskId)) runMap.set(r.taskId, r);

  const attention: AttentionItem[] = [];
  for (const t of shared) {
    if (!isOpenTask(t)) continue;
    const lbl = taskLabel(t.id, t.kind);
    const stage = stageOfTask(t, runMap.get(t.id), blockedIds.has(t.id));
    const overdue = Boolean(t.due && t.due < todayIso);
    if (stage === "review" || stage === "blocked" || overdue) {
      attention.push({
        id: `task-${lbl}`,
        dedupeKey: `task-${t.id}`,
        kind: stage === "review" ? "review_requested" : stage === "blocked" ? "blocked_agent" : "pending_decision",
        title: sanitizeTaskText(t.title, 120, lbl),
        note: `${lbl} · ${overdue ? `overdue ${t.due}` : STAGE_LABEL[stage]}`,
        timestamp: t.updatedAt,
        command: `packs tasks show ${lbl}`,
        icon: "tasks",
      });
    }
  }

  const activity: ActivityItem[] = [...shared]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 20)
    .map((t) => {
      const lbl = taskLabel(t.id, t.kind);
      return {
        id: `task-act-${lbl}`,
        title: `${lbl} · ${sanitizeTaskText(t.title, 120, lbl)}`,
        note: t.status,
        timestamp: t.updatedAt,
        command: `packs tasks show ${lbl}`,
        icon: "tasks",
      };
    });

  return {
    packId: "tasks",
    packName: "Tasks",
    stale: Boolean(input.stale || input.error),
    ...(input.error ? { staleNote: sanitizeTaskText(input.error, 160) } : {}),
    attention,
    activity,
  };
}
