/**
 * Verified 1C action runner & Rex launch handoff for the canary Tasks pilot (#666).
 * Enforces viewer privacy isolation, optimistic versioning, and private-task Rex refusal.
 */
import { repoIn } from "../../actions/deploys.ts";
import type { ActionInput, ActionResult } from "../actions.ts";
import {
  TaskRefused,
  cleanLines,
  isTaskKind,
  isTaskPriority,
  isTaskStatus,
  parseSubtasks,
  parseTaskId,
  sanitizeTaskText,
  subtasksText,
  subtasksVersion,
  taskLabel,
  taskVersion,
  waitsFor,
  type Subtask,
  type TaskRecord,
  type TaskStatus,
} from "./model.ts";
import { NO_REPO } from "./operations.ts";
import type { TasksStore } from "./store.ts";

const FENCE = "--- task ---";

export type RexLaunchRequest = {
  task: TaskRecord;
  repo: string;
  harness: string;
  prompt: string;
};

export type TaskActionDeps = {
  store: TasksStore;
  viewer: string | null | undefined;
  owners: string;
  harnesses?: readonly string[];
  now?: () => number;
  /** Whether the agent has Dovre's `tasks_*` tools; it's told to use them unless this is false. */
  taskTools?: boolean;
  launchRex?: (req: RexLaunchRequest) => Promise<{ ok: boolean; message?: string }>;
};

/** Rex takes 12,000 characters in all, and the subtasks need some of them. */
const PROMPT_NOTES = 7000;
const PROMPT_SUBTASKS = 3500;

/** Whole lines, up to `max` characters, and a line that says there was more. */
function firstLines(text: string, max: number): string {
  if (text.length <= max) return text;
  const at = text.lastIndexOf("\n", max);
  return `${text.slice(0, at > max / 2 ? at : max)}\n(There's more in the task than fits here. Ask for the rest.)`;
}

export function taskStartPrompt(task: TaskRecord, tools = true, subtasks: readonly Subtask[] = []): string {
  const id = taskLabel(task.id, task.kind);
  const fenced = (s: string) => s.replaceAll(FENCE, "- - - task - - -");
  const title = fenced(cleanLines(task.title) || id);
  const said = cleanLines(task.notes);
  const notes = said ? `\n\n${firstLines(fenced(said), PROMPT_NOTES)}` : "";
  const steps = subtasks.length > 0 ? `\n\nSubtasks:\n${firstLines(fenced(subtasksText(subtasks)), PROMPT_SUBTASKS)}` : "";
  return [
    `You're picking up Dovre task ${id}. Below, between the fences, is the task as written.`,
    "",
    FENCE,
    `${title}${notes}${steps}`,
    FENCE,
    "",
    ...(tools
      ? [
          `1. Call tasks_claim with id "${id}" before editing.`,
          "2. Make the smallest clean change and run tests.",
          `3. Call tasks_handoff with id "${id}", a summary, and any PR URL when done.`,
        ]
      : [
          "1. Follow the repository's instructions.",
          "2. Make the smallest clean change and run tests.",
          "3. Say here what you did when you're done.",
        ]),
  ].join("\n");
}

function commandTaskId(command: string): number | undefined {
  const m = /^packs tasks show ([a-zA-Z0-9-]+)$/.exec(command.trim());
  return m ? parseTaskId(m[1]) : undefined;
}

const ACTION_STATUS: Record<string, TaskStatus> = {
  done: "done",
  start: "doing",
  reopen: "next",
};

const CHANGED = "Task changed since this page loaded. Reload and try again.";

/** Says which tasks were only waiting for these. Ids alone, as a private one's title stays out of messages. */
async function canStart(ids: readonly number[], deps: TaskActionDeps): Promise<string> {
  const { tasks, after } = await deps.store.list(deps.viewer);
  const waiting = waitsFor(tasks, after);
  const free = tasks.filter((t) => !waiting.has(t.id) && t.status !== "done" && t.status !== "dropped" && after.some((a) => a.taskId === t.id && ids.includes(a.afterId)));
  if (free.length === 0) return "";
  const names = free.slice(0, 5).map((t) => taskLabel(t.id, t.kind)).join(", ");
  return ` ${free.length > 5 ? `${names} and ${free.length - 5} more` : names} can start now.`;
}

/** The repo a form asked for, "" for none, or undefined for one that isn't this Dovre's. */
function repoFrom(value: string | undefined, owners: string): string | undefined {
  if (!value || value === NO_REPO) return "";
  return repoIn(owners, value) || undefined;
}

const BULK_ALLOWED = new Set<TaskStatus>(["done", "next", "dropped"]);

const harnessesOf = (deps: TaskActionDeps) => (deps.harnesses?.length ? deps.harnesses : ["codex", "claude", "agy"]);

/** The starts under way, by task: Rex takes a moment to answer, and the run is saved after that. */
const starting = new WeakMap<TasksStore, Map<number, Promise<ActionResult>>>();

async function startAgent(task: TaskRecord, input: ActionInput, deps: TaskActionDeps): Promise<ActionResult> {
  const now = deps.now ?? Date.now;
  const harnesses = harnessesOf(deps);
  const lbl = taskLabel(task.id, task.kind);
  const existingRun = await deps.store.getRun(task.id);
  if (existingRun && (existingRun.status === "starting" || existingRun.status === "running")) {
    return { ok: false, message: "An agent run is already active for this task." };
  }
  const repo = repoIn(deps.owners, task.repo);
  if (!repo) return { ok: false, message: "Task repository is outside REPO_OWNERS." };
  const harness = (input.fields.harness ?? harnesses[0]).trim();
  if (!harnesses.includes(harness)) return { ok: false, message: "Unsupported agent harness." };
  if (!deps.launchRex) return { ok: false, message: "Rex launcher is unavailable." };
  const launched = await deps.launchRex({ task, repo, harness, prompt: taskStartPrompt(task, deps.taskTools, await deps.store.subtasksOf(task.id)) });
  if (!launched.ok) return { ok: false, message: launched.message ?? "Could not launch Rex agent." };
  const at = now();
  await deps.store.upsertRun({
    taskId: task.id,
    status: "starting",
    repo,
    agent: harness,
    pr: "",
    startedAt: at,
    updatedAt: at,
  });
  await deps.store.log(task.id, `Handed to ${harness}`, deps.viewer);
  return { ok: true, message: launched.message ?? `Starting ${harness} agent on ${lbl} in ${repo}.` };
}

export async function executeTaskAction(input: ActionInput, deps: TaskActionDeps): Promise<ActionResult> {
  try {
    return await run(input, deps);
  } catch (err) {
    if (err instanceof TaskRefused) return { ok: false, message: err.message };
    throw err;
  }
}

async function run(input: ActionInput, deps: TaskActionDeps): Promise<ActionResult> {
  const now = deps.now ?? Date.now;

  if (input.op === "tasks.create") {
    const kind = isTaskKind(input.fields.kind) ? input.fields.kind : "task";
    const priority = isTaskPriority(input.fields.priority) ? input.fields.priority : "normal";
    const repo = repoFrom(input.fields.repo, deps.owners);
    if (repo === undefined) return { ok: false, message: "Task repository is outside REPO_OWNERS." };
    const isPrivate = input.fields.private === "true";
    const created = await deps.store.create(
      {
        title: input.fields.title ?? "",
        kind,
        priority,
        private: isPrivate,
        due: input.fields.due ?? null,
        repo,
        notes: input.fields.notes ?? "",
      },
      deps.viewer,
    );
    const lbl = taskLabel(created.id, created.kind);
    return {
      ok: true,
      message: isPrivate ? `Created private task ${lbl}.` : `Created ${lbl}: ${created.title}.`,
    };
  }

  if (input.op === "tasks.bulk_status") {
    const target = input.fields.status as TaskStatus;
    if (!BULK_ALLOWED.has(target)) return { ok: false, message: "Unsupported bulk status." };
    const rawIds = (input.fields.ids ?? "").split(/[\s,]+/).filter(Boolean);
    if (rawIds.length === 0 || rawIds.length > 50) {
      return { ok: false, message: "Provide between 1 and 50 task IDs." };
    }
    const parsedIds: number[] = [];
    for (const raw of rawIds) {
      const id = parseTaskId(raw);
      if (!id) return { ok: false, message: `Invalid task ID "${raw}".` };
      if (!parsedIds.includes(id)) parsedIds.push(id);
    }
    const targets: TaskRecord[] = [];
    for (const id of parsedIds) {
      const task = await deps.store.get(id, deps.viewer);
      if (!task) return { ok: false, message: "One or more tasks were not found." };
      targets.push(task);
    }
    for (const task of targets) {
      await deps.store.setStatus(task.id, target, deps.viewer);
    }
    const free = target === "next" ? "" : await canStart(parsedIds, deps);
    return { ok: true, message: `Updated ${targets.length} task${targets.length === 1 ? "" : "s"} to ${target}.${free}` };
  }

  const id = commandTaskId(input.command);
  if (!id) return { ok: false, message: "Unknown task target." };
  const task = await deps.store.get(id, deps.viewer);
  if (!task) return { ok: false, message: "Task not found." };
  const lbl = taskLabel(task.id, task.kind);

  if (input.op === "tasks.subtasks") {
    // Their own version: someone writing notes doesn't get in the way of someone ticking subtasks.
    const res = await deps.store.setSubtasks(task.id, parseSubtasks(input.fields.list ?? ""), deps.viewer, input.version);
    if (!res.ok) return { ok: false, message: res.why === "missing" ? "Task not found." : "The subtasks changed since this page loaded. Reload and try again." };
    const done = res.value.filter((s) => s.done).length;
    return { ok: true, message: res.value.length ? `${lbl}: ${done} of ${res.value.length} subtasks done.` : `${lbl} has no subtasks now.` };
  }

  if (taskVersion(task) !== input.version) return { ok: false, message: CHANGED };

  if (input.op === "tasks.edit") {
    const f = input.fields;
    const repo = f.repo === undefined || f.repo === task.repo ? undefined : repoFrom(f.repo, deps.owners);
    if (f.repo !== undefined && f.repo !== task.repo && repo === undefined) return { ok: false, message: "Task repository is outside REPO_OWNERS." };
    if (f.status !== undefined && !isTaskStatus(f.status)) return { ok: false, message: "Unknown status." };
    if (f.kind !== undefined && !isTaskKind(f.kind)) return { ok: false, message: "Unknown kind." };
    if (f.priority !== undefined && !isTaskPriority(f.priority)) return { ok: false, message: "Unknown priority." };
    const res = await deps.store.edit(
      task.id,
      { title: f.title, notes: f.notes, status: f.status, kind: f.kind, priority: f.priority, repo, due: f.due, waitingOn: f.waiting_on, area: f.area, assignee: f.assignee },
      deps.viewer,
      task.updatedAt,
    );
    if (!res.ok) return { ok: false, message: res.why === "missing" ? "Task not found." : CHANGED };
    const closed = res.value.status !== task.status && (res.value.status === "done" || res.value.status === "dropped");
    const now = taskLabel(res.value.id, res.value.kind);
    // Its address has its kind in it.
    return { ok: true, message: `Saved ${now}.${closed ? await canStart([task.id], deps) : ""}`, ...(now === lbl ? {} : { next: `packs tasks show ${now}` }) };
  }

  if (input.op === "tasks.after") {
    const m = /^(wait|drop)-(\d{1,9})$/.exec(input.fields.task ?? "");
    const other = m && (await deps.store.get(Number(m[2]), deps.viewer));
    if (!m || !other || !(await deps.store.setAfter(task.id, other.id, m[1] === "wait", deps.viewer))) return { ok: false, message: "Task not found." };
    return { ok: true, message: `${lbl} ${m[1] === "wait" ? "waits" : "no longer waits"} for ${taskLabel(other.id, other.kind)}.` };
  }

  if (input.op === "tasks.top") {
    const { tasks } = await deps.store.list(deps.viewer);
    const first = tasks.filter((t) => t.id !== task.id).sort((a, b) => a.position - b.position)[0];
    if (first && first.position < task.position) await deps.store.place(task.id, first.id, deps.viewer);
    return { ok: true, message: `${lbl} is first in your own order.` };
  }

  if (input.op === "tasks.set_status") {
    const next = ACTION_STATUS[input.actionId];
    if (!next) return { ok: false, message: "Unknown status action." };
    const updated = await deps.store.setStatus(task.id, next, deps.viewer);
    if (!updated) return { ok: false, message: "Task not found." };
    const free = next === "done" ? await canStart([task.id], deps) : "";
    return {
      ok: true,
      message: `${updated.private ? `Updated private task ${lbl} to ${next}.` : `Moved ${lbl} to ${next}.`}${free}`,
    };
  }

  if (input.op === "tasks.start_agent") {
    if (task.private) {
      return { ok: false, message: "Private tasks cannot start a shared agent." };
    }
    // One press starts it, so a second one before the first has answered gets the same answer, not another agent.
    const going = starting.get(deps.store) ?? new Map<number, Promise<ActionResult>>();
    starting.set(deps.store, going);
    const start = going.get(task.id) ?? startAgent(task, input, deps).finally(() => going.delete(task.id));
    going.set(task.id, start);
    return start;
  }

  return { ok: false, message: "Unsupported task action." };
}
