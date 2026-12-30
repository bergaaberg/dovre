/**
 * D1/KV persistence store for the canary Tasks pilot (#666).
 * Enforces `tasks_*` migration isolation, `scopedKv` preferences, and strict viewer scoping.
 */
import type { D1 } from "../../db.ts";
import { applyPackMigrations, scopedKv, type KvStore } from "../persistence.ts";
import {
  TASK_LIMITS,
  TaskRefused,
  atMost,
  cleanLine,
  cleanLines,
  goesInCircle,
  isDay,
  isOpenTask,
  isTaskSort,
  isTaskStage,
  normalizeViewer,
  sanitizeTaskText,
  subtasksVersion,
  visibleToViewer,
  type Subtask,
  type TaskAfter,
  type TaskEvent,
  type TaskKind,
  type TaskPriority,
  type TaskRecord,
  type TaskRunRecord,
  type TaskRunStatus,
  type TaskSort,
  type TaskStage,
  type TaskStatus,
  type TodoImportItem,
} from "./model.ts";
import {
  TASKS_MIGRATIONS,
  mapActivityRow,
  mapRunRow,
  mapSubtaskRow,
  mapTaskRow,
  type ActivityRow,
  type RunRow,
  type SubtaskRow,
  type TaskRow,
} from "./schema.ts";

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

/** What can be changed on a task. What's left out stays as it is. */
export type TaskPatch = Partial<Omit<NewTaskInput, "private">>;

/** `changed`: someone else got there first, and nothing was written. */
export type Written<T> = { ok: true; value: T } | { ok: false; why: "missing" | "changed" };

export type TasksData = {
  tasks: TaskRecord[];
  runs: TaskRunRecord[];
  subtasks: Subtask[];
  after: TaskAfter[];
  /** The last few things that happened to each task, newest first. */
  activity: TaskEvent[];
};

const EVENTS_SHOWN = 8;
/** Saying the same again within this long moves the line instead of adding one. */
const SAME_EDIT_MS = 10 * 60_000;
const ITEMS = "SELECT i.*, o.position FROM tasks_items i LEFT JOIN tasks_order o ON o.task_id = i.id";

const COLUMNS = {
  title: "title",
  notes: "notes",
  kind: "kind",
  status: "status",
  priority: "priority",
  area: "area",
  repo: "repo",
  due: "due",
  waitingOn: "waiting_on",
  assignee: "assignee",
} as const satisfies Record<keyof TaskPatch, string>;

/** What the activity calls them. */
const SAID: Record<keyof TaskPatch, string> = {
  title: "title",
  notes: "notes",
  kind: "type",
  status: "status",
  priority: "priority",
  area: "area",
  repo: "repo",
  due: "due date",
  waitingOn: "who it waits for",
  assignee: "assignee",
};

/** The values as they're kept. Throws on one that can't be, with a message for the person. */
function checked(input: TaskPatch): TaskPatch {
  const out: TaskPatch = { ...input };
  const line = (what: string, value: string, max: number) => atMost(what, cleanLine(value), max);
  if (input.title !== undefined) {
    out.title = line("The title", input.title, TASK_LIMITS.title);
    if (!out.title) throw new TaskRefused("Task title is required.");
  }
  if (input.notes !== undefined) out.notes = atMost("The note", cleanLines(input.notes), TASK_LIMITS.notes);
  if (input.area !== undefined) out.area = line("The area", input.area, 64);
  if (input.repo !== undefined) out.repo = line("The repo", input.repo, 120);
  if (input.waitingOn !== undefined) out.waitingOn = line("Who it waits for", input.waitingOn, 120);
  if (input.assignee !== undefined) out.assignee = line("The assignee", input.assignee, 120);
  if (input.due !== undefined) {
    out.due = input.due?.trim() || null;
    if (out.due && !isDay(out.due)) throw new TaskRefused("Due date must be a day that exists, as YYYY-MM-DD.");
  }
  return out;
}

const statusSaid = (status: TaskStatus) => (status === "done" ? "Done" : status === "dropped" ? "Dropped" : `Moved to ${status}`);
const quoted = (title: string) => `"${title}"`;

/** What to write in the activity about a new list of subtasks. */
function subtasksSaid(before: readonly Subtask[], after: readonly { id?: number; title: string; done: boolean }[]): string {
  const was = new Map(before.map((s) => [s.id, s]));
  const fresh = after.filter((s) => s.id === undefined);
  const ticked = after.filter((s) => s.id !== undefined && s.done && !was.get(s.id)!.done);
  const back = after.filter((s) => s.id !== undefined && !s.done && was.get(s.id)!.done);
  const renamed = after.filter((s) => s.id !== undefined && s.title !== was.get(s.id)!.title);
  const gone = before.filter((s) => !after.some((a) => a.id === s.id));
  const say = (verb: string, list: readonly { title: string }[]) => (list.length === 0 ? [] : [`${verb} ${list.length === 1 ? quoted(list[0]!.title) : `${list.length} subtasks`}`]);
  return [...say("Added", fresh), ...say("Finished", ticked), ...say("Reopened", back), ...say("Renamed", renamed), ...say("Removed", gone)].join(", ") || "Subtasks put in another order";
}

export type TaskPrefs = { sort?: TaskSort; stage?: TaskStage };

export function createTasksStore(db: D1, opts?: { kv?: KvStore; now?: () => number }) {
  const now = opts?.now ?? Date.now;
  const kv = opts?.kv ? scopedKv(opts.kv, "tasks") : undefined;

  async function migrate(): Promise<string[]> {
    return applyPackMigrations(db, "tasks", TASKS_MIGRATIONS, { now });
  }

  /** Everything one person can see. A relation or an event that names a task they can't is left out. */
  async function list(viewer: string | null | undefined): Promise<TasksData> {
    const [taskRes, runRes, subtaskRes, afterRes, activityRes] = await Promise.all([
      db.prepare(`${ITEMS} ORDER BY i.id ASC`).all<TaskRow>(),
      db.prepare("SELECT * FROM tasks_runs").all<RunRow>(),
      db.prepare("SELECT * FROM tasks_subtasks ORDER BY task_id, position, id").all<SubtaskRow>(),
      db.prepare("SELECT task_id, other_id FROM tasks_relations WHERE kind = 'after' ORDER BY task_id, other_id").all<{ task_id: number; other_id: number }>(),
      db
        .prepare("SELECT id, task_id, at, who, text, about FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY task_id ORDER BY id DESC) AS n FROM tasks_activity) WHERE n <= ? ORDER BY id DESC")
        .bind(EVENTS_SHOWN)
        .all<ActivityRow>(),
    ]);
    const tasks = taskRes.results.map(mapTaskRow).filter((t) => visibleToViewer(t, viewer));
    const visibleIds = new Set(tasks.map((t) => t.id));
    const runs = runRes.results
      .map(mapRunRow)
      .filter((r): r is TaskRunRecord => Boolean(r && visibleIds.has(r.taskId)));
    return {
      tasks,
      runs,
      subtasks: subtaskRes.results.map(mapSubtaskRow).filter((s) => visibleIds.has(s.taskId)),
      after: afterRes.results
        .map((r) => ({ taskId: Number(r.task_id), afterId: Number(r.other_id) }))
        .filter((a) => visibleIds.has(a.taskId) && visibleIds.has(a.afterId)),
      activity: activityRes.results.map(mapActivityRow).filter((e) => visibleIds.has(e.taskId) && (e.about === null || visibleIds.has(e.about))),
    };
  }

  async function get(id: number, viewer: string | null | undefined): Promise<TaskRecord | undefined> {
    const row = await db.prepare(`${ITEMS} WHERE i.id = ?`).bind(id).first<TaskRow>();
    if (!row) return undefined;
    const task = mapTaskRow(row);
    return visibleToViewer(task, viewer) ? task : undefined;
  }

  async function getRun(taskId: number): Promise<TaskRunRecord | undefined> {
    const row = await db.prepare("SELECT * FROM tasks_runs WHERE task_id = ?").bind(taskId).first<RunRow>();
    return row ? mapRunRow(row) : undefined;
  }

  async function subtasksOf(taskId: number): Promise<Subtask[]> {
    const res = await db.prepare("SELECT * FROM tasks_subtasks WHERE task_id = ? ORDER BY position, id").bind(taskId).all<SubtaskRow>();
    return res.results.map(mapSubtaskRow);
  }

  /** Adds a line to a task's activity. `about`: the other task it names, so only those who can see that one read it. */
  async function log(taskId: number, text: string, viewer: string | null | undefined, about: number | null = null): Promise<void> {
    const at = now();
    const who = normalizeViewer(viewer);
    const last = await db.prepare("SELECT * FROM tasks_activity WHERE task_id = ? ORDER BY id DESC LIMIT 1").bind(taskId).first<ActivityRow>();
    if (last && last.text === text && last.who === who && last.about === about && at - Number(last.at) < SAME_EDIT_MS) {
      await db.prepare("UPDATE tasks_activity SET at = ? WHERE id = ?").bind(at, last.id).run();
      return;
    }
    await db.prepare("INSERT INTO tasks_activity (task_id, at, who, text, about) VALUES (?, ?, ?, ?, ?)").bind(taskId, at, who, text, about).run();
  }

  async function create(input: NewTaskInput, viewer: string | null | undefined): Promise<TaskRecord> {
    const it = checked({ ...input });
    const at = now();
    const status: TaskStatus = input.status ?? "inbox";
    const doneAt = status === "done" || status === "dropped" ? at : null;
    const res = await db
      .prepare(
        "INSERT INTO tasks_items (kind, title, notes, status, priority, area, repo, due, waiting_on, created_by, assignee, private, source, created_at, updated_at, status_at, done_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?) RETURNING *",
      )
      .bind(
        input.kind ?? "task",
        it.title!,
        it.notes ?? "",
        status,
        input.priority ?? "normal",
        it.area ?? "",
        it.repo ?? "",
        it.due ?? null,
        it.waitingOn ?? "",
        normalizeViewer(viewer),
        it.assignee ?? "",
        Boolean(input.private),
        at,
        at,
        at,
        doneAt,
      )
      .run();
    const task = mapTaskRow(res.results[0] as TaskRow);
    await log(task.id, "Added", viewer);
    return task;
  }

  /** `version`: the `updatedAt` it's based on. When the task has moved on since, nothing is written. */
  async function edit(id: number, patch: TaskPatch, viewer: string | null | undefined, version?: number): Promise<Written<TaskRecord>> {
    const it = checked(patch);
    const existing = await get(id, viewer);
    if (!existing) return { ok: false, why: "missing" };
    if (version !== undefined && existing.updatedAt !== version) return { ok: false, why: "changed" };
    const keys = (Object.keys(COLUMNS) as (keyof TaskPatch)[]).filter((k) => it[k] !== undefined && it[k] !== existing[k]);
    if (keys.length === 0) return { ok: true, value: existing };
    // Two writes in the same millisecond are still two versions.
    const at = Math.max(now(), existing.updatedAt + 1);
    const set = keys.map((k) => `${COLUMNS[k]} = ?`);
    const values: (string | number | null)[] = keys.map((k) => it[k] ?? null);
    if (it.status !== undefined && keys.includes("status")) {
      set.push("status_at = ?", "done_at = ?");
      values.push(at, isOpenTask({ status: it.status }) ? null : at);
    }
    const res = await db
      .prepare(`UPDATE tasks_items SET ${set.join(", ")}, updated_at = ? WHERE id = ? AND updated_at = ? RETURNING *`)
      .bind(...values, at, id, existing.updatedAt)
      .run();
    if (!res.results[0]) return { ok: false, why: "changed" };
    if (keys.includes("status")) await log(id, statusSaid(it.status!), viewer);
    const rest = keys.filter((k) => k !== "status");
    if (rest.length > 0) await log(id, `Changed ${rest.map((k) => SAID[k]).join(", ")}`, viewer);
    return { ok: true, value: { ...mapTaskRow(res.results[0] as TaskRow), position: existing.position } };
  }

  async function setStatus(
    id: number,
    status: TaskStatus,
    viewer: string | null | undefined,
  ): Promise<TaskRecord | undefined> {
    // It says where the task goes whatever else changed, so it tries again when someone got in between.
    for (let i = 0; i < 3; i++) {
      const res = await edit(id, { status }, viewer);
      if (res.ok) return res.value;
      if (res.why === "missing") return undefined;
    }
    throw new TaskRefused("The task kept changing. Try again.");
  }

  /**
   * Makes `items` the task's subtasks, in that order. One with the `id` of a subtask is that one, and
   * without an id one with the same title as before is. `version` is `subtasksVersion` of what the list was made from.
   */
  async function setSubtasks(
    taskId: number,
    items: readonly { id?: number; title: string; done: boolean }[],
    viewer: string | null | undefined,
    version?: string,
  ): Promise<Written<Subtask[]>> {
    if (items.length > TASK_LIMITS.subtasks) throw new TaskRefused(`A task has room for ${TASK_LIMITS.subtasks} subtasks, and this is ${items.length}.`);
    if (!(await get(taskId, viewer))) return { ok: false, why: "missing" };
    const before = await subtasksOf(taskId);
    if (version !== undefined && subtasksVersion(before) !== version) return { ok: false, why: "changed" };
    const known = new Set(items.map((i) => i.id));
    const left = [...before];
    const after = items.map((item) => {
      const title = atMost("A subtask", cleanLine(item.title), TASK_LIMITS.title);
      if (!title) throw new TaskRefused("A subtask needs some words.");
      let i = item.id === undefined ? -1 : left.findIndex((s) => s.id === item.id);
      if (i < 0) i = left.findIndex((s) => s.title === title && !known.has(s.id));
      const same = i < 0 ? undefined : left.splice(i, 1)[0];
      return { ...(same ? { id: same.id } : {}), title, done: item.done };
    });
    if (after.length === before.length && after.every((s, i) => s.id === before[i]!.id && s.title === before[i]!.title && s.done === before[i]!.done)) return { ok: true, value: before };
    await db.batch([
      ...left.map((s) => db.prepare("DELETE FROM tasks_subtasks WHERE id = ?").bind(s.id)),
      ...after.map((s, i) =>
        s.id === undefined
          ? db.prepare("INSERT INTO tasks_subtasks (task_id, title, done, position) VALUES (?, ?, ?, ?)").bind(taskId, s.title, s.done, i)
          : db.prepare("UPDATE tasks_subtasks SET title = ?, done = ?, position = ? WHERE id = ?").bind(s.title, s.done, i, s.id),
      ),
    ]);
    await log(taskId, subtasksSaid(before, after), viewer);
    return { ok: true, value: await subtasksOf(taskId) };
  }

  /** Makes a task wait for another, or stop waiting. False when either is gone, or isn't this person's to see. */
  async function setAfter(taskId: number, afterId: number, waits: boolean, viewer: string | null | undefined): Promise<boolean> {
    const { tasks, after } = await list(viewer);
    if (!tasks.some((t) => t.id === taskId) || !tasks.some((t) => t.id === afterId)) return false;
    if (after.some((a) => a.taskId === taskId && a.afterId === afterId) === waits) return true;
    if (waits && goesInCircle(after, taskId, afterId)) throw new TaskRefused("Those two would wait for each other.");
    await db
      .prepare(waits ? "INSERT OR IGNORE INTO tasks_relations (task_id, kind, other_id) VALUES (?, 'after', ?)" : "DELETE FROM tasks_relations WHERE task_id = ? AND kind = 'after' AND other_id = ?")
      .bind(taskId, afterId)
      .run();
    await log(taskId, waits ? "Waits for" : "No longer waits for", viewer, afterId);
    return true;
  }

  /** Puts a task right before another in one's own order, or last without one. */
  async function place(id: number, beforeId: number | undefined, viewer: string | null | undefined): Promise<boolean> {
    if (id === beforeId) return true;
    if (!(await get(id, viewer)) || (beforeId !== undefined && !(await get(beforeId, viewer)))) return false;
    // Everyone's: a task keeps its place among those this person can't see.
    const all = (await db.prepare(ITEMS).all<TaskRow>()).results.map(mapTaskRow).sort((a, b) => a.position - b.position || a.id - b.id);
    const rest = all.filter((t) => t.id !== id);
    const i = beforeId === undefined ? rest.length : rest.findIndex((t) => t.id === beforeId);
    // A task added later is at minus its id, and comes before everything here.
    const first = -(Math.max(...all.map((t) => t.id)) + 1);
    const low = rest[i - 1]?.position ?? first;
    const high = rest[i]?.position ?? Math.max(low, 0) + 1;
    const between = (low + high) / 2;
    const put = (taskId: number, position: number) =>
      db.prepare("INSERT INTO tasks_order (task_id, position) VALUES (?, ?) ON CONFLICT(task_id) DO UPDATE SET position = excluded.position").bind(taskId, position);
    if (between > low && between < high) {
      await put(id, between).run();
      return true;
    }
    // No number is left between the two, so everything gets a new one.
    const order = [...rest.slice(0, i).map((t) => t.id), id, ...rest.slice(i).map((t) => t.id)];
    await db.batch(order.map((taskId, n) => put(taskId, first + ((n + 1) * -first) / (order.length + 1))));
    return true;
  }

  async function upsertRun(run: TaskRunRecord): Promise<void> {
    await db
      .prepare(
        "INSERT INTO tasks_runs (task_id, status, repo, agent, pr, started_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(task_id) DO UPDATE SET status = excluded.status, repo = excluded.repo, agent = excluded.agent, pr = excluded.pr, started_at = excluded.started_at, updated_at = excluded.updated_at",
      )
      .bind(run.taskId, run.status, run.repo, run.agent, run.pr, run.startedAt, run.updatedAt)
      .run();
  }

  /** Moves a run on from one of `from`, and says whether it did. Someone else may have moved it first. */
  async function moveRun(taskId: number, from: readonly TaskRunStatus[], to: TaskRunStatus, pr?: string): Promise<boolean> {
    const res = await db
      .prepare(`UPDATE tasks_runs SET status = ?, pr = COALESCE(?, pr), updated_at = ? WHERE task_id = ? AND status IN (${from.map(() => "?").join(", ")})`)
      .bind(to, pr ?? null, now(), taskId, ...from)
      .run();
    return res.meta.changes > 0;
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

  return { migrate, list, get, getRun, subtasksOf, create, edit, setStatus, setSubtasks, setAfter, place, log, upsertRun, moveRun, importTodos, getPrefs, setPrefs };
}

export type TasksStore = ReturnType<typeof createTasksStore>;
