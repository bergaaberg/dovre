/**
 * Verified 1C action runner & Rex launch handoff for the canary Tasks pilot (#666).
 * Enforces viewer privacy isolation, optimistic versioning, and private-task Rex refusal.
 */
import { repoIn } from "../../actions/deploys.ts";
import type { ActionInput, ActionResult } from "../actions.ts";
import {
  isTaskKind,
  isTaskPriority,
  parseTaskId,
  sanitizeTaskText,
  taskLabel,
  taskVersion,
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

export function taskStartPrompt(task: TaskRecord, tools = true): string {
  const id = taskLabel(task.id, task.kind);
  const fenced = (s: string) => s.replaceAll(FENCE, "- - - task - - -");
  const title = fenced(sanitizeTaskText(task.title, 200, id));
  const notes = task.notes.trim() ? `\n\n${fenced(sanitizeTaskText(task.notes, 2000))}` : "";
  return [
    `You're picking up Dovre task ${id}. Below, between the fences, is the task as written.`,
    "",
    FENCE,
    `${title}${notes}`,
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
  const launched = await deps.launchRex({ task, repo, harness, prompt: taskStartPrompt(task, deps.taskTools) });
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
  return { ok: true, message: launched.message ?? `Starting ${harness} agent on ${lbl} in ${repo}.` };
}

export async function executeTaskAction(
  input: ActionInput,
  deps: TaskActionDeps,
): Promise<ActionResult> {
  const now = deps.now ?? Date.now;

  if (input.op === "tasks.create") {
    const title = sanitizeTaskText(input.fields.title, 200);
    if (!title) return { ok: false, message: "Task title is required." };
    const dueRaw = (input.fields.due ?? "").trim();
    if (dueRaw && !/^\d{4}-\d{2}-\d{2}$/.test(dueRaw)) {
      return { ok: false, message: "Due date must be YYYY-MM-DD." };
    }
    const notesRaw = (input.fields.notes ?? "")
      .replace(/\r\n/g, "\n")
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "")
      .trim()
      .slice(0, 6000);
    const kind = isTaskKind(input.fields.kind) ? input.fields.kind : "task";
    const priority = isTaskPriority(input.fields.priority) ? input.fields.priority : "normal";
    const wanted = input.fields.repo && input.fields.repo !== NO_REPO ? input.fields.repo : "";
    const repo = wanted ? repoIn(deps.owners, wanted) : "";
    if (repo === null || repo === undefined) return { ok: false, message: "Task repository is outside REPO_OWNERS." };
    const isPrivate = input.fields.private === "true";
    const created = await deps.store.create(
      {
        title,
        kind,
        priority,
        private: isPrivate,
        ...(dueRaw ? { due: dueRaw } : {}),
        ...(repo ? { repo } : {}),
        ...(notesRaw ? { notes: notesRaw } : {}),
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
    return { ok: true, message: `Updated ${targets.length} task${targets.length === 1 ? "" : "s"} to ${target}.` };
  }

  const id = commandTaskId(input.command);
  if (!id) return { ok: false, message: "Unknown task target." };
  const task = await deps.store.get(id, deps.viewer);
  if (!task) return { ok: false, message: "Task not found." };
  if (taskVersion(task) !== input.version) {
    return { ok: false, message: "Task changed since this page loaded. Reload and try again." };
  }
  const lbl = taskLabel(task.id, task.kind);

  if (input.op === "tasks.set_status") {
    const next = ACTION_STATUS[input.actionId];
    if (!next) return { ok: false, message: "Unknown status action." };
    const updated = await deps.store.setStatus(task.id, next, deps.viewer);
    if (!updated) return { ok: false, message: "Task not found." };
    return {
      ok: true,
      message: updated.private ? `Updated private task ${lbl} to ${next}.` : `Moved ${lbl} to ${next}.`,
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
