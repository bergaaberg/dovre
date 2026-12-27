/**
 * Pure domain model for the canary Tasks pilot (#666).
 * Single source of truth for types, privacy scoping, stage classification, filtering, and sorting.
 */
export const TASK_KINDS = ["task", "bug", "pm", "adr", "dec", "aud"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];
export const TASK_KIND_PREFIX: Record<TaskKind, string> = {
  task: "T",
  bug: "BUG",
  pm: "PM",
  adr: "ADR",
  dec: "DEC",
  aud: "AUD",
};

export const TASK_STATUSES = ["inbox", "next", "doing", "waiting", "later", "done", "dropped"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ["urgent", "high", "normal", "low"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_STAGES = ["review", "running", "ready", "blocked", "inbox", "done"] as const;
export type TaskStage = (typeof TASK_STAGES)[number];

export const TASK_SORTS = ["priority", "due", "updated", "stage"] as const;
export type TaskSort = (typeof TASK_SORTS)[number];

export const RUN_STATUSES = ["starting", "running", "handed-off", "done"] as const;
export type TaskRunStatus = (typeof RUN_STATUSES)[number];

export const STAGE_LABEL: Record<TaskStage, string> = {
  review: "Review",
  running: "Running",
  ready: "Ready",
  blocked: "Blocked",
  inbox: "Inbox",
  done: "Done",
};

export type TaskRecord = {
  id: number;
  kind: TaskKind;
  title: string;
  notes: string;
  status: TaskStatus;
  priority: TaskPriority;
  area: string;
  repo: string;
  due: string | null;
  waitingOn: string;
  createdBy: string;
  assignee: string;
  private: boolean;
  source: string | null;
  createdAt: number;
  updatedAt: number;
  statusAt: number;
  doneAt: number | null;
};

export type TaskRunRecord = {
  taskId: number;
  status: TaskRunStatus;
  repo: string;
  agent: string;
  pr: string;
  startedAt: number | null;
  updatedAt: number;
};

export type TaskFilter = {
  status?: TaskStatus;
  kind?: TaskKind;
  stage?: TaskStage;
  sort?: TaskSort;
  limit?: number;
  includeClosed?: boolean;
};

export type TodoImportItem = {
  id: number;
  title: string;
  done?: boolean;
  due?: string | null;
  area?: string;
};

export const isTaskKind = (v: unknown): v is TaskKind =>
  typeof v === "string" && (TASK_KINDS as readonly string[]).includes(v);
export const isTaskStatus = (v: unknown): v is TaskStatus =>
  typeof v === "string" && (TASK_STATUSES as readonly string[]).includes(v);
export const isTaskPriority = (v: unknown): v is TaskPriority =>
  typeof v === "string" && (TASK_PRIORITIES as readonly string[]).includes(v);
export const isTaskStage = (v: unknown): v is TaskStage =>
  typeof v === "string" && (TASK_STAGES as readonly string[]).includes(v);
export const isTaskSort = (v: unknown): v is TaskSort =>
  typeof v === "string" && (TASK_SORTS as readonly string[]).includes(v);

export function sanitizeTaskText(value: unknown, max: number, fallback = ""): string {
  if (typeof value !== "string") return fallback;
  return (
    value
      .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "")
      .replace(/[<>]/g, "")
      .replace(/\bstyle\s*=/gi, "style:")
      .replace(/\b(?:javascript|data|vbscript)\s*:/gi, "")
      .trim()
      .slice(0, max) || fallback
  );
}

export const taskLabel = (id: number, kind: TaskKind = "task"): string =>
  `${TASK_KIND_PREFIX[kind]}-${id}`;

/** Parse "T-42", "BUG-7", "42", "#42" → 42; undefined otherwise. */
export function parseTaskId(raw: unknown): number | undefined {
  const m = /^\s*(?:(?:t|bug|pm|adr|dec|aud)-?|#)?(\d{1,9})\s*$/i.exec(String(raw ?? ""));
  const n = m ? Number(m[1]) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

/** Normalized viewer identity: lowercase email, or "" for local single-user mode. */
export const normalizeViewer = (who: string | null | undefined): string =>
  (who ?? "").trim().toLowerCase();

/** Strict privacy rule: private tasks are visible only to their creator. */
export const visibleToViewer = (
  task: Pick<TaskRecord, "private" | "createdBy">,
  viewer: string | null | undefined,
): boolean => !task.private || normalizeViewer(task.createdBy) === normalizeViewer(viewer);

export const isOpenTask = (task: Pick<TaskRecord, "status">): boolean =>
  task.status !== "done" && task.status !== "dropped";

/** Stage order matches `dovre-home/packs/tasks/flow.ts`. */
export function stageOfTask(
  task: Pick<TaskRecord, "status">,
  run?: Pick<TaskRunRecord, "status">,
  blocked = false,
): TaskStage {
  if (!isOpenTask(task)) return "done";
  if (run?.status === "handed-off") return "review";
  if (run?.status === "running" || run?.status === "starting" || task.status === "doing") return "running";
  if (blocked || task.status === "waiting") return "blocked";
  if (task.status === "inbox") return "inbox";
  return "ready";
}

export const taskVersion = (task: Pick<TaskRecord, "updatedAt" | "status">): string =>
  `v${task.updatedAt}-${task.status}`;

const PRIORITY_RANK: Record<TaskPriority, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

/** Filter & sort tasks strictly after applying viewer privacy isolation. */
export function filterAndSortTasks(
  tasks: readonly TaskRecord[],
  runs: ReadonlyMap<number, TaskRunRecord>,
  blockedIds: ReadonlySet<number>,
  filter: TaskFilter,
  viewer: string | null | undefined,
): TaskRecord[] {
  const showClosed = filter.includeClosed || filter.status === "done" || filter.status === "dropped" || filter.stage === "done";
  const matched = tasks.filter((t) => {
    if (!visibleToViewer(t, viewer)) return false;
    if (!showClosed && !isOpenTask(t)) return false;
    if (filter.status && t.status !== filter.status) return false;
    if (filter.kind && t.kind !== filter.kind) return false;
    if (filter.stage && stageOfTask(t, runs.get(t.id), blockedIds.has(t.id)) !== filter.stage) return false;
    return true;
  });

  const sort = filter.sort ?? "priority";
  matched.sort((a, b) => {
    if (sort === "due") {
      const da = a.due ?? "9999-99-99";
      const db = b.due ?? "9999-99-99";
      if (da !== db) return da < db ? -1 : 1;
    } else if (sort === "stage") {
      const sa = TASK_STAGES.indexOf(stageOfTask(a, runs.get(a.id), blockedIds.has(a.id)));
      const sb = TASK_STAGES.indexOf(stageOfTask(b, runs.get(b.id), blockedIds.has(b.id)));
      if (sa !== sb) return sa - sb;
    } else if (sort === "updated") {
      if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
    } else {
      const pa = PRIORITY_RANK[a.priority];
      const pb = PRIORITY_RANK[b.priority];
      if (pa !== pb) return pa - pb;
    }
    if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
    return a.id - b.id;
  });

  return filter.limit !== undefined ? matched.slice(0, Math.max(0, filter.limit)) : matched;
}
