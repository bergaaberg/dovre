/**
 * D1 migrations and row mappers for the canary Tasks pilot (#666).
 */
import type { PackMigration } from "../persistence.ts";
import {
  isTaskKind,
  isTaskPriority,
  isTaskStatus,
  normalizeViewer,
  type Subtask,
  type TaskEvent,
  type TaskKind,
  type TaskRecord,
  type TaskRunRecord,
  type TaskRunStatus,
} from "./model.ts";

export const TASKS_MIGRATIONS: readonly PackMigration[] = [
  {
    id: "001_items",
    sql: [
      "CREATE TABLE IF NOT EXISTS tasks_items (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL DEFAULT 'task', title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'inbox', priority TEXT NOT NULL DEFAULT 'normal', area TEXT NOT NULL DEFAULT '', repo TEXT NOT NULL DEFAULT '', due TEXT, waiting_on TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL DEFAULT '', assignee TEXT NOT NULL DEFAULT '', private INTEGER NOT NULL DEFAULT 0, source TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, status_at INTEGER NOT NULL, done_at INTEGER)",
      "CREATE INDEX IF NOT EXISTS tasks_items_status ON tasks_items (status, done_at)",
      "CREATE UNIQUE INDEX IF NOT EXISTS tasks_items_source ON tasks_items (source) WHERE source IS NOT NULL",
    ].join("; "),
  },
  {
    id: "002_runs",
    sql: "CREATE TABLE IF NOT EXISTS tasks_runs (task_id INTEGER PRIMARY KEY, status TEXT NOT NULL DEFAULT '', repo TEXT NOT NULL DEFAULT '', agent TEXT NOT NULL DEFAULT '', pr TEXT NOT NULL DEFAULT '', started_at INTEGER, updated_at INTEGER NOT NULL)",
  },
  {
    // Only new tables: two hosted copies can start at once, and adding a column twice fails.
    id: "003_holds",
    sql: [
      "CREATE TABLE IF NOT EXISTS tasks_subtasks (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL, title TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL)",
      "CREATE INDEX IF NOT EXISTS tasks_subtasks_task ON tasks_subtasks (task_id, position)",
      "CREATE TABLE IF NOT EXISTS tasks_relations (task_id INTEGER NOT NULL, kind TEXT NOT NULL, other_id INTEGER NOT NULL, PRIMARY KEY (task_id, kind, other_id))",
      "CREATE TABLE IF NOT EXISTS tasks_order (task_id INTEGER PRIMARY KEY, position REAL NOT NULL)",
      "CREATE TABLE IF NOT EXISTS tasks_activity (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL, at INTEGER NOT NULL, who TEXT NOT NULL DEFAULT '', text TEXT NOT NULL, about INTEGER)",
      "CREATE INDEX IF NOT EXISTS tasks_activity_task ON tasks_activity (task_id, id)",
    ].join("; "),
  },
  {
    // What the agents on tasks sign in with (`run-keys.ts`), as hashes.
    id: "004_run_keys",
    sql: "CREATE TABLE IF NOT EXISTS tasks_run_keys (id TEXT PRIMARY KEY, task_id INTEGER NOT NULL, agent TEXT NOT NULL, hash TEXT NOT NULL, made_at INTEGER NOT NULL, ended_at INTEGER)",
  },
];

export type TaskRow = {
  id: number;
  kind: string;
  title: string;
  notes: string;
  status: string;
  priority: string;
  area: string;
  repo: string;
  due: string | null;
  waiting_on: string;
  created_by: string;
  assignee: string;
  private: number;
  source: string | null;
  created_at: number;
  updated_at: number;
  status_at: number;
  done_at: number | null;
  /** From `tasks_order`, for a task that has been moved. */
  position?: number | null;
};

export type SubtaskRow = { id: number; task_id: number; title: string; done: number };
export type ActivityRow = { id: number; task_id: number; at: number; who: string; text: string; about: number | null };

export type RunRow = {
  task_id: number;
  status: string;
  repo: string;
  agent: string;
  pr: string;
  started_at: number | null;
  updated_at: number;
};

/** What Dovre 1.x calls them. */
const OLD_KINDS: Record<string, TaskKind> = { decision: "dec", audit: "aud" };

const RUN_STATUS_SET = new Set<string>(["starting", "running", "handed-off", "done"]);

export function mapTaskRow(r: TaskRow): TaskRecord {
  return {
    id: Number(r.id),
    kind: isTaskKind(r.kind) ? r.kind : (OLD_KINDS[r.kind] ?? "task"),
    title: r.title,
    notes: r.notes,
    status: isTaskStatus(r.status) ? r.status : "inbox",
    priority: isTaskPriority(r.priority) ? r.priority : "normal",
    area: r.area,
    repo: r.repo,
    due: r.due,
    waitingOn: r.waiting_on,
    createdBy: normalizeViewer(r.created_by),
    assignee: r.assignee,
    private: Boolean(r.private),
    source: r.source,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    statusAt: Number(r.status_at),
    doneAt: r.done_at === null ? null : Number(r.done_at),
    position: r.position ?? -Number(r.id),
  };
}

export const mapSubtaskRow = (r: SubtaskRow): Subtask => ({ id: Number(r.id), taskId: Number(r.task_id), title: r.title, done: Boolean(r.done) });

export const mapActivityRow = (r: ActivityRow): TaskEvent => ({
  id: Number(r.id),
  taskId: Number(r.task_id),
  at: Number(r.at),
  who: r.who,
  text: r.text,
  about: r.about === null ? null : Number(r.about),
});

export function mapRunRow(r: RunRow): TaskRunRecord | undefined {
  if (!RUN_STATUS_SET.has(r.status)) return undefined;
  return {
    taskId: Number(r.task_id),
    status: r.status as TaskRunStatus,
    repo: r.repo,
    agent: r.agent,
    pr: r.pr,
    startedAt: r.started_at === null ? null : Number(r.started_at),
    updatedAt: Number(r.updated_at),
  };
}
