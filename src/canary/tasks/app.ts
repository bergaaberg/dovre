/**
 * The Tasks page Dovre draws itself, on one's own machine: its script and styles (`page/`), and what it
 * asks for. A hosted Dovre, Terminal and the CLI have the blocks (`project.ts`).
 *
 * Every change is a list of small steps, and answers with the steps that take it back. Undo is then a
 * write like any other: it's logged, and it's refused when someone has changed the same thing since.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repoIn } from "../../actions/deploys.ts";
import { dtf } from "../../when.ts";
import { type AppFile, type AppShown, type CallDone, answerCall, appFiles } from "../pack-app.ts";
import { type TaskActionDeps, executeTaskAction } from "./actions.ts";
import {
  TASK_LIMITS,
  TaskRefused,
  isOpenTask,
  isTaskKind,
  isTaskPriority,
  isTaskStatus,
  subtasksVersion,
  taskLabel,
  taskVersion,
  type Subtask,
  type TaskRecord,
} from "./model.ts";
import type { TaskPatch, TasksStore } from "./store.ts";

/** What the page can change on a task. */
type Editable = Pick<TaskRecord, "title" | "notes" | "kind" | "status" | "priority" | "repo" | "due" | "waitingOn">;
const EDITABLE = ["title", "notes", "kind", "status", "priority", "repo", "due", "waitingOn"] as const satisfies readonly (keyof Editable)[];
type Item = { id?: number; title: string; done: boolean };

/** `was`: what it has to be for the step to be right. When it isn't, nothing is written. */
export type TaskStep =
  | { do: "add"; set: Partial<Editable> & { title: string }; subtasks: string[]; private: boolean }
  | { do: "edit"; id: number; set: Partial<Editable>; was: Partial<Editable> }
  | { do: "subtask"; id: number; sub: number; set: { title?: string; done?: boolean } | null; was?: string }
  | { do: "subtasks.add"; id: number; titles: string[] }
  | { do: "subtasks.put"; id: number; items: Item[]; was: Item[] }
  | { do: "own"; id: number; sub: number }
  | { do: "after"; id: number; other: number; waits: boolean }
  | { do: "place"; id: number; before: number | null };

const MOST_STEPS = 400;
const GONE = "That task isn't there any more.";
const CHANGED = "It was changed somewhere else in the meantime.";
const NOT_RIGHT = "Dovre didn't understand that. Reload the page and try again.";

/** Refused because something else got there first; the page then offers what was written again. */
class Changed extends TaskRefused {}

type Raw = Record<string, unknown>;
const isRaw = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const wrong = (): never => { throw new TaskRefused(NOT_RIGHT); };
const idOf = (v: unknown): number => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : wrong());
const textOf = (v: unknown): string => (typeof v === "string" ? v : wrong());
const yes = (v: unknown): boolean => (typeof v === "boolean" ? v : wrong());
const listOf = <T>(v: unknown, max: number, one: (v: unknown) => T): T[] => (Array.isArray(v) && v.length <= max ? v.map(one) : wrong());

function valuesOf(v: unknown): Partial<Editable> {
  if (!isRaw(v)) return wrong();
  const out: Raw = {};
  for (const [key, value] of Object.entries(v)) {
    const ok =
      key === "kind" ? isTaskKind(value)
      : key === "status" ? isTaskStatus(value)
      : key === "priority" ? isTaskPriority(value)
      : key === "due" ? value === null || typeof value === "string"
      : (EDITABLE as readonly string[]).includes(key) && typeof value === "string";
    if (!ok) wrong();
    out[key] = value;
  }
  return out as Partial<Editable>;
}
const itemOf = (v: unknown): Item => (isRaw(v) ? { ...(v.id === undefined ? {} : { id: idOf(v.id) }), title: textOf(v.title), done: yes(v.done) } : wrong());

/** A step as the page sent it, checked. */
function stepOf(v: unknown): TaskStep {
  if (!isRaw(v)) return wrong();
  switch (v.do) {
    case "add": {
      const set = valuesOf(v.set);
      return { do: "add", set: { ...set, title: textOf(set.title) }, subtasks: listOf(v.subtasks ?? [], TASK_LIMITS.subtasks, textOf), private: v.private === true };
    }
    case "edit": return { do: "edit", id: idOf(v.id), set: valuesOf(v.set), was: valuesOf(v.was ?? {}) };
    case "subtask": {
      const set = v.set === null ? null : isRaw(v.set) ? { ...(v.set.title === undefined ? {} : { title: textOf(v.set.title) }), ...(v.set.done === undefined ? {} : { done: yes(v.set.done) }) } : wrong();
      return { do: "subtask", id: idOf(v.id), sub: idOf(v.sub), set, ...(v.was === undefined ? {} : { was: textOf(v.was) }) };
    }
    case "subtasks.add": return { do: "subtasks.add", id: idOf(v.id), titles: listOf(v.titles, TASK_LIMITS.subtasks, textOf) };
    case "subtasks.put": return { do: "subtasks.put", id: idOf(v.id), items: listOf(v.items, TASK_LIMITS.subtasks, itemOf), was: listOf(v.was, TASK_LIMITS.subtasks, itemOf) };
    case "own": return { do: "own", id: idOf(v.id), sub: idOf(v.sub) };
    case "after": return { do: "after", id: idOf(v.id), other: idOf(v.other), waits: yes(v.waits) };
    case "place": return { do: "place", id: idOf(v.id), before: v.before === null ? null : idOf(v.before) };
    default: return wrong();
  }
}

export type TasksAppDeps = Pick<TaskActionDeps, "launchRex" | "harnesses" | "taskTools"> & {
  store: TasksStore;
  viewer: string;
  owners: string;
  repos: readonly string[];
  timeZone?: string;
  /** Reads the tasks again for the rest of Dovre, and the agents when one was started. */
  refresh(started: boolean): Promise<void>;
  now: () => number;
  log: (line: string) => void;
};

export type TasksApp = { shown: AppShown; file(name: string): AppFile | undefined; call(name: string, request: Request, done?: CallDone): Promise<Response | undefined> };

const page = (name: string) => readFileSync(join(import.meta.dirname, "page", name), "utf8").replaceAll("\r\n", "\n");

export async function createTasksApp(deps: TasksAppDeps): Promise<TasksApp> {
  const { store, viewer, now } = deps;
  const dayOf = (at: number) => dtf("en-CA", { timeZone: deps.timeZone ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

  /** What the page shows: everything open, and what was finished today. */
  async function state() {
    const data = await store.list(viewer);
    const today = dayOf(now());
    const tasks = data.tasks
      .filter((t) => isOpenTask(t) || (t.status === "done" && t.doneAt !== null && dayOf(t.doneAt) === today))
      .sort((a, b) => a.position - b.position || a.id - b.id);
    const named = new Map(data.tasks.map((t) => [t.id, taskLabel(t.id, t.kind)]));
    const shown = new Set(tasks.map((t) => t.id));
    const subtasks = Map.groupBy(data.subtasks, (s) => s.taskId);
    const after = Map.groupBy(data.after, (a) => a.taskId);
    const events = Map.groupBy(data.activity, (e) => e.taskId);
    const runs = new Map(data.runs.map((r) => [r.taskId, r]));
    return {
      today,
      now: now(),
      repos: deps.repos,
      agents: deps.launchRex ? (deps.harnesses ?? []) : [],
      limits: TASK_LIMITS,
      tasks: tasks.map((t) => {
        const run = runs.get(t.id);
        const is = run?.status === "handed-off" ? "back" : run?.status === "starting" || run?.status === "running" ? "on" : undefined;
        return {
          id: t.id, label: named.get(t.id)!, kind: t.kind, title: t.title, notes: t.notes, status: t.status, priority: t.priority,
          repo: t.repo, due: t.due, waitingOn: t.waitingOn, private: t.private,
          subtasks: (subtasks.get(t.id) ?? []).map(({ id, title, done }) => ({ id, title, done })),
          after: (after.get(t.id) ?? []).map((a) => a.afterId).filter((id) => shown.has(id)),
          run: is ? { is, by: run!.agent, since: run!.startedAt, pr: run!.pr } : null,
          events: (events.get(t.id) ?? []).map((e) => ({ at: e.at, text: e.about === null ? e.text : `${e.text} ${named.get(e.about)}` })),
        };
      }),
    };
  }

  const need = async (id: number): Promise<TaskRecord> => (await store.get(id, viewer)) ?? (() => { throw new TaskRefused(GONE); })();
  const bare = (list: readonly Subtask[]): Item[] => list.map(({ id, title, done }) => ({ id, title, done }));
  const same = (a: readonly Item[], b: readonly Item[]) => a.length === b.length && a.every((s, i) => s.title === b[i]!.title && s.done === b[i]!.done);

  function patchOf(set: Partial<Editable>, had = ""): TaskPatch {
    // A repo it already had stays, also when it isn't among the owners' any more.
    if (!set.repo || set.repo === had) return set;
    const repo = repoIn(deps.owners, set.repo);
    if (!repo) throw new TaskRefused("That repo isn't one of this Dovre's.");
    return { ...set, repo };
  }

  async function edit(id: number, set: Partial<Editable>, was: Partial<Editable>): Promise<TaskStep[]> {
    for (let i = 0; i < 3; i++) {
      const before = await need(id);
      const keys = EDITABLE.filter((k) => set[k] !== undefined);
      if (EDITABLE.some((k) => was[k] !== undefined && was[k] !== before[k])) throw new Changed(CHANGED);
      const res = await store.edit(id, patchOf(set, before.repo), viewer, before.updatedAt);
      // Something else on it changed just now, so look again.
      if (!res.ok) continue;
      const changed = keys.filter((k) => res.value[k] !== before[k]);
      if (!changed.length) return [];
      const pick = (t: TaskRecord) => Object.fromEntries(changed.map((k) => [k, t[k]])) as Partial<Editable>;
      return [{ do: "edit", id, set: pick(before), was: pick(res.value) }];
    }
    throw new Changed(CHANGED);
  }

  async function subtasks(id: number, change: (now: Item[]) => Item[]): Promise<TaskStep[]> {
    await need(id);
    const before = await store.subtasksOf(id);
    const res = await store.setSubtasks(id, change(bare(before)), viewer, subtasksVersion(before));
    if (!res.ok) throw new Changed(res.why === "missing" ? GONE : CHANGED);
    return same(bare(before), bare(res.value)) ? [] : [{ do: "subtasks.put", id, items: bare(before), was: bare(res.value) }];
  }

  /** What comes right after a task in one's own order. */
  async function nextTo(id: number): Promise<number | null> {
    const { tasks } = await store.list(viewer);
    const order = tasks.sort((a, b) => a.position - b.position || a.id - b.id);
    return order[order.findIndex((t) => t.id === id) + 1]?.id ?? null;
  }

  const drop = (task: TaskRecord): TaskStep => ({ do: "edit", id: task.id, set: { status: "dropped" }, was: { status: task.status } });

  /** Does one step, and adds what takes it back to `undo` as soon as it's done. */
  async function take(step: TaskStep, undo: (steps: TaskStep[]) => void, made: number[]): Promise<void> {
    switch (step.do) {
      case "add": {
        const task = await store.create({ ...patchOf(step.set), title: step.set.title, status: step.set.status ?? "inbox", private: step.private }, viewer);
        undo([drop(task)]);
        made.push(task.id);
        if (step.subtasks.length) await subtasks(task.id, () => step.subtasks.map((title) => ({ title, done: false })));
        return;
      }
      case "edit": return undo(await edit(step.id, step.set, step.was));
      case "subtask": return undo(await subtasks(step.id, (list) => {
        const it = list.find((s) => s.id === step.sub);
        if (!it || (step.was !== undefined && it.title !== step.was)) throw new Changed(CHANGED);
        return step.set === null ? list.filter((s) => s !== it) : list.map((s) => (s === it ? { ...s, ...step.set } : s));
      }));
      case "subtasks.add": return undo(await subtasks(step.id, (list) => [...list, ...step.titles.map((title) => ({ title, done: false }))]));
      case "subtasks.put": return undo(await subtasks(step.id, (list) => {
        if (!same(list, step.was)) throw new Changed(CHANGED);
        return step.items;
      }));
      case "own": {
        const from = await need(step.id);
        const it = (await store.subtasksOf(from.id)).find((s) => s.id === step.sub);
        if (!it) throw new Changed(CHANGED);
        // Made before it's taken away, so it's never in neither place. It's as private as where it came from.
        const task = await store.create({ title: it.title, status: it.done ? "done" : "next", priority: from.priority, area: from.area, repo: from.repo, private: from.private }, viewer);
        undo([drop(task)]);
        made.push(task.id);
        const before = await nextTo(from.id);
        if (before !== task.id) await store.place(task.id, before ?? undefined, viewer);
        await store.log(task.id, "Taken out of", viewer, from.id);
        return undo(await subtasks(from.id, (list) => list.filter((s) => s.id !== it.id)));
      }
      case "after": {
        const had = (await store.list(viewer)).after.some((a) => a.taskId === step.id && a.afterId === step.other);
        if (!(await store.setAfter(step.id, step.other, step.waits, viewer))) throw new TaskRefused(GONE);
        return had === step.waits ? undefined : undo([{ ...step, waits: had }]);
      }
      case "place": {
        const before = await nextTo((await need(step.id)).id);
        if (before === step.before) return;
        if (!(await store.place(step.id, step.before ?? undefined, viewer))) throw new TaskRefused(GONE);
        return undo([{ do: "place", id: step.id, before }]);
      }
    }
  }

  // One at a time: two ticks at once would each start from what was there before the other.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = last.then(work, work);
    last = mine.catch(() => {});
    return mine;
  };

  /** `refused` hears of a change that wasn't made, or only in part, for the log. */
  async function change(input: unknown, refused: (why: string) => void) {
    const undo: TaskStep[] = [];
    const made: number[] = [];
    let said: { ok: true } | { ok: false; message: string; changed: boolean } = { ok: true };
    try {
      const steps = listOf(isRaw(input) ? input.steps : undefined, MOST_STEPS, stepOf);
      for (const step of steps) await take(step, (back) => void undo.unshift(...back), made);
    } catch (err) {
      if (!(err instanceof TaskRefused)) throw err;
      said = { ok: false, message: err.message, changed: err instanceof Changed };
      refused(undo.length ? "Refused halfway: some of it was changed." : "Refused, and nothing was changed.");
    }
    return { ...said, undo, made, state: await state() };
  }

  async function start(input: unknown, refused: (why: string) => void) {
    let res: { ok: boolean; message: string };
    try {
      if (!isRaw(input)) return wrong();
      const task = await need(idOf(input.id));
      res = await executeTaskAction(
        { op: "tasks.start_agent", actionId: "start-agent", command: `packs tasks show ${taskLabel(task.id, task.kind)}`, version: taskVersion(task), fields: { harness: textOf(input.agent) } },
        { ...deps, harnesses: deps.harnesses ?? [] },
      );
    } catch (err) {
      if (!(err instanceof TaskRefused)) throw err;
      res = { ok: false, message: err.message };
    }
    if (!res.ok) refused("No agent was started.");
    return { ok: res.ok, message: res.message, undo: [], made: [], state: await state() };
  }

  const { shown, files } = await appFiles("tasks", { script: page("page.js"), styles: page("page.css"), covers: "page" });

  return {
    shown,
    file: (name) => files.get(name),
    call(name, request, done) {
      let why: string | undefined;
      const refused = (text: string) => { why = text; };
      return answerCall(
        {
          calls: {
            list: { run: () => state() },
            change: { writes: true, run: (_: undefined, input) => inTurn(() => change(input, refused)) },
            // Not in turn: Rex can take a moment, and `startAgent` sees to it that a task gets one agent.
            start: { writes: true, run: (_: undefined, input) => start(input, refused) },
          },
        },
        undefined,
        name,
        request,
        (line) => deps.log(`Tasks: ${line}`),
        // A refusal is an answer to the page, and still not something that was done.
        { done: (ok, error) => done?.(ok && !why, error ?? why) ?? Promise.resolve(), refresh: () => deps.refresh(name === "start") },
      );
    },
  };
}
