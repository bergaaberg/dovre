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

/** `own`: the order they've been put in. */
export const TASK_SORTS = ["priority", "due", "updated", "stage", "own"] as const;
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
  /** Its place in one's own order, lowest first. The newest comes first until it's moved. */
  position: number;
};

export type Subtask = { id: number; taskId: number; title: string; done: boolean };

/** `taskId` waits until `afterId` is done. */
export type TaskAfter = { taskId: number; afterId: number };

/** `about`: another task it's about, named after the text. */
export type TaskEvent = { id: number; taskId: number; at: number; who: string; text: string; about: number | null };

export const TASK_LIMITS = { title: 200, notes: 20_000, subtasks: 80 } as const;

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

const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;

/** Text as it was written, with its lines. What a page may show of it is the view's to say. */
export const cleanLines = (value: string): string => value.replace(/\r\n?/g, "\n").replace(CONTROL, "").trim();

/** The same on one line. */
export const cleanLine = (value: string): string => cleanLines(value).replace(/\s+/g, " ");

/** Something a task can't hold. Its message is for the person who tried. */
export class TaskRefused extends Error {}

/** Refuses what's too long, since cutting it would lose what someone wrote. */
export function atMost(what: string, value: string, max: number): string {
  if (value.length > max) throw new TaskRefused(`${what} is too long: ${value.length} characters, and ${max} is the most.`);
  return value;
}

/** A day that exists, as YYYY-MM-DD. */
export function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value);
}

/** Subtasks as text, a line each: `- [x] Draw it`. */
export const subtasksText = (subtasks: readonly Pick<Subtask, "title" | "done">[]): string =>
  subtasks.map((s) => `- [${s.done ? "x" : " "}] ${s.title}`).join("\n");

/** Reads such a text, or any list with a line for each. */
export function parseSubtasks(text: string): { title: string; done: boolean }[] {
  const out: { title: string; done: boolean }[] = [];
  for (const line of cleanLines(text).split("\n")) {
    const m = /^\s*(?:(?:[-*]|\d+[.)])\s+)?(?:\[([ xX]?)\]\s*)?(.*)$/.exec(line);
    const title = atMost("A subtask", cleanLine(m?.[2] ?? ""), TASK_LIMITS.title);
    if (title) out.push({ title, done: m?.[1]?.toLowerCase() === "x" });
  }
  if (out.length > TASK_LIMITS.subtasks) throw new TaskRefused(`A task has room for ${TASK_LIMITS.subtasks} subtasks, and this is ${out.length}.`);
  return out;
}

/** Changes when a subtask does, so a form can tell that its text is old. */
export function subtasksVersion(subtasks: readonly Subtask[]): string {
  let h = 0x811c9dc5;
  for (const c of JSON.stringify(subtasks.map((s) => [s.id, s.title, s.done]))) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193);
  return `s${subtasks.length}-${(h >>> 0).toString(36)}`;
}

/** The open tasks each open task still waits for. `tasks` are those one person can see. */
export function waitsFor(tasks: readonly TaskRecord[], after: readonly TaskAfter[]): Map<number, TaskRecord[]> {
  const open = new Map(tasks.filter(isOpenTask).map((t) => [t.id, t]));
  const out = new Map<number, TaskRecord[]>();
  for (const a of after) {
    const first = open.get(a.afterId);
    if (first && open.has(a.taskId)) out.set(a.taskId, [...(out.get(a.taskId) ?? []), first]);
  }
  return out;
}

/** Whether making `taskId` wait for `afterId` would have them wait for each other. */
export function goesInCircle(after: readonly TaskAfter[], taskId: number, afterId: number): boolean {
  const seen = new Set<number>();
  const next = [afterId];
  for (let id = next.pop(); id !== undefined; id = next.pop()) {
    if (id === taskId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const a of after) if (a.taskId === id) next.push(a.afterId);
  }
  return false;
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
    } else if (sort === "own") {
      if (a.position !== b.position) return a.position - b.position;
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
