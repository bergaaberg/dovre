/**
 * D1/KV persistence store for the canary Tasks pilot (#666).
 * Enforces `tasks_*` migration isolation, `scopedKv` preferences, and strict viewer scoping.
 */
import type { D1 } from "../../db.ts";
import { applyCanaryMigrations, scopedKv, type CanaryKv } from "../persistence.ts";
import {
  isTaskSort,
  isTaskStage,
  normalizeViewer,
  sanitizeTaskText,
  visibleToViewer,
  type TaskKind,
  type TaskPriority,
  type TaskRecord,
  type TaskRunRecord,
  type TaskSort,
  type TaskStage,
  type TaskStatus,
  type TodoImportItem,
} from "./model.ts";
import { TASKS_MIGRATIONS, mapRunRow, mapTaskRow, type RunRow, type TaskRow } from "./schema.ts";

export { TASKS_MIGRATIONS };

export type NewTaskInput = {
  kind?: TaskKind;
  title: string;
  notes?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  area?: string;
  repo?: string;
  due?: string | null;
  waitingOn?: string;
  assignee?: string;
  private?: boolean;
};

export type TaskPrefs = { sort?: TaskSort; stage?: TaskStage };

export function createTasksStore(db: D1, opts?: { kv?: CanaryKv; now?: () => number }) {
  const now = opts?.now ?? Date.now;
  const kv = opts?.kv ? scopedKv(opts.kv, "tasks") : undefined;

  async function migrate(): Promise<string[]> {
    return applyCanaryMigrations(db, "tasks", TASKS_MIGRATIONS, { now });
  }

  async function list(viewer: string | null | undefined): Promise<{ tasks: TaskRecord[]; runs: TaskRunRecord[] }> {
    const [taskRes, runRes] = await Promise.all([
      db.prepare("SELECT * FROM tasks_items ORDER BY id ASC").all<TaskRow>(),
      db.prepare("SELECT * FROM tasks_runs").all<RunRow>(),
    ]);
    const tasks = taskRes.results.map(mapTaskRow).filter((t) => visibleToViewer(t, viewer));
    const visibleIds = new Set(tasks.map((t) => t.id));
    const runs = runRes.results
      .map(mapRunRow)
      .filter((r): r is TaskRunRecord => Boolean(r && visibleIds.has(r.taskId)));
    return { tasks, runs };
  }

  async function get(id: number, viewer: string | null | undefined): Promise<TaskRecord | undefined> {
    const row = await db.prepare("SELECT * FROM tasks_items WHERE id = ?").bind(id).first<TaskRow>();
    if (!row) return undefined;
    const task = mapTaskRow(row);
    return visibleToViewer(task, viewer) ? task : undefined;
  }

  async function getRun(taskId: number): Promise<TaskRunRecord | undefined> {
    const row = await db.prepare("SELECT * FROM tasks_runs WHERE task_id = ?").bind(taskId).first<RunRow>();
    return row ? mapRunRow(row) : undefined;
  }

  async function create(input: NewTaskInput, viewer: string | null | undefined): Promise<TaskRecord> {
    const title = sanitizeTaskText(input.title, 200);
    if (!title) throw new Error("Task title is required.");
    const at = now();
    const status: TaskStatus = input.status ?? "inbox";
    const doneAt = status === "done" || status === "dropped" ? at : null;
    const res = await db
      .prepare(
        "INSERT INTO tasks_items (kind, title, notes, status, priority, area, repo, due, waiting_on, created_by, assignee, private, source, created_at, updated_at, status_at, done_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?) RETURNING *",
      )
      .bind(
        input.kind ?? "task",
        title,
        sanitizeTaskText(input.notes ?? "", 4000),
        status,
        input.priority ?? "normal",
        sanitizeTaskText(input.area ?? "", 64),
        sanitizeTaskText(input.repo ?? "", 120),
        input.due ? sanitizeTaskText(input.due, 20) : null,
        sanitizeTaskText(input.waitingOn ?? "", 120),
        normalizeViewer(viewer),
        sanitizeTaskText(input.assignee ?? "", 120),
        Boolean(input.private),
        at,
        at,
        at,
        doneAt,
      )
      .run();
    return mapTaskRow(res.results[0] as TaskRow);
  }

  async function setStatus(
    id: number,
    status: TaskStatus,
    viewer: string | null | undefined,
  ): Promise<TaskRecord | undefined> {
    const existing = await get(id, viewer);
    if (!existing) return undefined;
    const at = now();
    const doneAt = status === "done" || status === "dropped" ? at : null;
    const res = await db
      .prepare("UPDATE tasks_items SET status = ?, status_at = ?, updated_at = ?, done_at = ? WHERE id = ? RETURNING *")
      .bind(status, at, at, doneAt, id)
      .run();
    return res.results[0] ? mapTaskRow(res.results[0] as TaskRow) : undefined;
  }

  async function upsertRun(run: TaskRunRecord): Promise<void> {
    await db
      .prepare(
        "INSERT INTO tasks_runs (task_id, status, repo, agent, pr, started_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(task_id) DO UPDATE SET status = excluded.status, repo = excluded.repo, agent = excluded.agent, pr = excluded.pr, started_at = excluded.started_at, updated_at = excluded.updated_at",
      )
      .bind(run.taskId, run.status, run.repo, run.agent, run.pr, run.startedAt, run.updatedAt)
      .run();
  }

  /** Idempotently import legacy `todo` items keyed by `source = "todo:<id>"`. */
  async function importTodos(items: readonly TodoImportItem[], viewer: string | null | undefined): Promise<number> {
    const createdBy = normalizeViewer(viewer);
    const at = now();
    let imported = 0;
    for (const item of items) {
      const title = sanitizeTaskText(item.title, 200);
      if (!title || !Number.isSafeInteger(item.id) || item.id < 1) continue;
      const status: TaskStatus = item.done ? "done" : "next";
      const res = await db
        .prepare(
          "INSERT OR IGNORE INTO tasks_items (kind, title, notes, status, priority, area, repo, due, waiting_on, created_by, assignee, private, source, created_at, updated_at, status_at, done_at) VALUES ('task', ?, '', ?, 'normal', ?, '', ?, '', ?, '', 0, ?, ?, ?, ?, ?)",
        )
        .bind(
          title,
          status,
          sanitizeTaskText(item.area ?? "", 64),
          item.due ? sanitizeTaskText(item.due, 20) : null,
          createdBy,
          `todo:${item.id}`,
          at,
          at,
          at,
          item.done ? at : null,
        )
        .run();
      imported += res.meta.changes;
    }
    return imported;
  }

  async function getPrefs(viewer: string | null | undefined): Promise<TaskPrefs> {
    if (!kv) return {};
    const raw = await kv.get(`prefs:${normalizeViewer(viewer) || "local"}`);
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      return {
        ...(isTaskSort(parsed.sort) ? { sort: parsed.sort } : {}),
        ...(isTaskStage(parsed.stage) ? { stage: parsed.stage } : {}),
      };
    } catch {
      return {};
    }
  }

  async function setPrefs(viewer: string | null | undefined, prefs: TaskPrefs): Promise<void> {
    if (!kv) return;
    const clean: TaskPrefs = {
      ...(isTaskSort(prefs.sort) ? { sort: prefs.sort } : {}),
      ...(isTaskStage(prefs.stage) ? { stage: prefs.stage } : {}),
    };
    await kv.put(`prefs:${normalizeViewer(viewer) || "local"}`, JSON.stringify(clean));
  }

  return { migrate, list, get, getRun, create, setStatus, upsertRun, importTodos, getPrefs, setPrefs };
}

export type TasksStore = ReturnType<typeof createTasksStore>;
