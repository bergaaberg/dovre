/**
 * D1 migrations and row mappers for the canary Tasks pilot (#666).
 */
import type { CanaryMigration } from "../persistence.ts";
import {
  isTaskKind,
  isTaskPriority,
  isTaskStatus,
  normalizeViewer,
  type TaskRecord,
  type TaskRunRecord,
  type TaskRunStatus,
} from "./model.ts";

export const TASKS_MIGRATIONS: readonly CanaryMigration[] = [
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
};

export type RunRow = {
  task_id: number;
  status: string;
  repo: string;
  agent: string;
  pr: string;
  started_at: number | null;
  updated_at: number;
};

const RUN_STATUS_SET = new Set<string>(["starting", "running", "handed-off", "done"]);

export function mapTaskRow(r: TaskRow): TaskRecord {
  return {
    id: Number(r.id),
    kind: isTaskKind(r.kind) ? r.kind : "task",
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
  };
}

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
