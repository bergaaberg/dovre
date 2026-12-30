/**
 * Operation specs, action descriptors, and flag parsing for the canary Tasks pilot (#666).
 */
import { BLOCK_LIMITS, type ActionDescriptor, type ActionField } from "../blocks.ts";
import type { OperationSpec } from "../operations.ts";
import {
  TASK_KINDS,
  TASK_LIMITS,
  TASK_PRIORITIES,
  TASK_SORTS,
  TASK_STAGES,
  TASK_STATUSES,
  isOpenTask,
  isTaskKind,
  isTaskSort,
  isTaskStage,
  isTaskStatus,
  cleanLine,
  cleanLines,
  sanitizeTaskText,
  subtasksText,
  subtasksVersion,
  taskLabel,
  taskVersion,
  type Subtask,
  type TaskFilter,
  type TaskRecord,
  type TaskRunRecord,
} from "./model.ts";

export const TASKS_OPERATIONS: readonly OperationSpec[] = [
  {
    id: "pack.tasks.list",
    command: "packs tasks list",
    title: "Tasks list",
    summary: "Filter and sort visible tasks",
    pack: "tasks",
    params: [
      { name: "status", kind: "enum", flag: "--status", optional: true, values: [...TASK_STATUSES], help: "Task status" },
      { name: "kind", kind: "enum", flag: "--kind", optional: true, values: [...TASK_KINDS], help: "Record kind" },
      { name: "stage", kind: "enum", flag: "--stage", optional: true, values: [...TASK_STAGES], help: "Flow stage" },
      { name: "sort", kind: "enum", flag: "--sort", optional: true, values: [...TASK_SORTS], help: "Sort order" },
      { name: "limit", kind: "int", flag: "--limit", optional: true, min: 1, max: 100, help: "Max records (1-100)" },
    ],
  },
  {
    id: "pack.tasks.board",
    command: "packs tasks board",
    title: "Tasks board",
    summary: "View tasks grouped by workflow stage",
    pack: "tasks",
    params: [
      { name: "stage", kind: "enum", flag: "--stage", optional: true, values: [...TASK_STAGES], help: "Limit to stage" },
    ],
  },
  {
    id: "pack.tasks.done",
    command: "packs tasks done",
    title: "Complete task",
    summary: "Mark a task done (browser confirmation required)",
    pack: "tasks",
    mutates: true,
    params: [{ name: "id", kind: "id", help: "Task ID" }],
  },
  {
    id: "pack.tasks.start",
    command: "packs tasks start",
    title: "Start agent on task",
    summary: "Hand off a shared task to Rex (browser confirmation required)",
    pack: "tasks",
    mutates: true,
    params: [{ name: "id", kind: "id", help: "Task ID" }],
  },
  {
    id: "pack.tasks.edit",
    command: "packs tasks edit",
    title: "Edit task",
    summary: "Change what a task says (browser confirmation required)",
    pack: "tasks",
    mutates: true,
    params: [{ name: "id", kind: "id", help: "Task ID" }],
  },
  {
    id: "pack.tasks.subtasks",
    command: "packs tasks subtasks",
    title: "Edit subtasks",
    summary: "Add, tick or remove a task's subtasks (browser confirmation required)",
    pack: "tasks",
    mutates: true,
    params: [{ name: "id", kind: "id", help: "Task ID" }],
  },
  {
    id: "pack.tasks.after",
    command: "packs tasks after",
    title: "Wait for another task",
    summary: "Have a task wait until another is done (browser confirmation required)",
    pack: "tasks",
    mutates: true,
    params: [{ name: "id", kind: "id", help: "Task ID" }],
  },
  {
    id: "pack.tasks.top",
    command: "packs tasks top",
    title: "Put first",
    summary: "Put a task first in one's own order (browser confirmation required)",
    pack: "tasks",
    mutates: true,
    params: [{ name: "id", kind: "id", help: "Task ID" }],
  },
  {
    id: "pack.tasks.create",
    command: "packs tasks create",
    title: "Create task",
    summary: "Create a new task (browser confirmation required)",
    pack: "tasks",
    mutates: true,
  },
];

/** What the form's repo field says for a task without one. */
export const NO_REPO = "none";

/** `now`: what the task has, which is offered also when it isn't among them any more. */
function repoField(repos: readonly string[], now = ""): ActionField[] {
  const offered = [...new Set([...(now ? [now] : []), ...repos])].slice(0, BLOCK_LIMITS.maxActionOptions - 1);
  if (offered.length === 0) return [];
  return [{ name: "repo", label: "Repository", kind: "select", defaultValue: now || NO_REPO, options: [{ value: NO_REPO, label: "None" }, ...offered.map((r) => ({ value: r, label: r }))] }];
}

const kindField = (now: string): ActionField => ({ name: "kind", label: "Kind", kind: "select", defaultValue: now, options: TASK_KINDS.map((k) => ({ value: k, label: k.toUpperCase() })) });
const priorityField = (now: string): ActionField => ({ name: "priority", label: "Priority", kind: "select", defaultValue: now, options: TASK_PRIORITIES.map((p) => ({ value: p, label: p })) });

/** `repos`: the ones a task can be for. Without any, the form doesn't ask. */
export function taskPageActions(repos: readonly string[] = []): ActionDescriptor[] {
  return [
    {
      id: "create",
      op: "tasks.create",
      label: "New task",
      question: "Create this task?",
      writeKind: "tasks.create",
      version: "list",
      tone: "accent",
      fields: [
        { name: "title", label: "Title", kind: "text", required: true, maxLength: TASK_LIMITS.title, placeholder: "Describe the task" },
        kindField("task"),
        priorityField("normal"),
        ...repoField(repos),
        { name: "due", label: "Due", kind: "text", placeholder: "YYYY-MM-DD" },
        { name: "notes", label: "Notes", kind: "textarea", maxLength: TASK_LIMITS.notes, placeholder: "Context or acceptance criteria" },
        { name: "private", label: "Private", kind: "checkbox" },
      ],
    },
    {
      id: "bulk-status",
      op: "tasks.bulk_status",
      label: "Update selected",
      question: "Update status for the selected tasks?",
      writeKind: "tasks.bulk",
      version: "list",
      tone: "warn",
      bulk: { paramName: "ids", maxItems: 50, itemLabel: "tasks" },
      fields: [
        { name: "ids", label: "Task IDs", kind: "text", required: true, placeholder: "T-1, T-2" },
        {
          name: "status",
          label: "Status",
          kind: "select",
          defaultValue: "done",
          options: [
            { value: "done", label: "done" },
            { value: "next", label: "next" },
            { value: "dropped", label: "dropped" },
          ],
        },
      ],
    },
  ];
}

export function taskDetailActions(
  task: TaskRecord,
  rexEnabled: boolean,
  harnesses: readonly string[],
  run?: TaskRunRecord,
  has: {
    repos?: readonly string[];
    subtasks?: readonly Subtask[];
    /** What it waits for. */
    after?: readonly TaskRecord[];
    /** What it could wait for. */
    others?: readonly TaskRecord[];
  } = {},
): ActionDescriptor[] {
  const lbl = taskLabel(task.id, task.kind);
  const version = taskVersion(task);
  const out: ActionDescriptor[] = [];
  if (isOpenTask(task)) {
    out.push(
      { id: "done", op: "tasks.set_status", label: "Mark done", question: `Mark ${lbl} as done?`, writeKind: "tasks.status", version, tone: "ok" },
      { id: "start", op: "tasks.set_status", label: "Start", question: `Move ${lbl} to doing?`, writeKind: "tasks.status", version, tone: "accent" },
    );
  } else {
    out.push({ id: "reopen", op: "tasks.set_status", label: "Reopen", question: `Reopen ${lbl} to next?`, writeKind: "tasks.status", version, tone: "warn" });
  }
  const text = (name: string, label: string, value: string, placeholder?: string): ActionField => ({
    name, label, kind: "text", ...(cleanLine(value) ? { defaultValue: cleanLine(value) } : {}), ...(placeholder ? { placeholder } : {}),
  });
  const notes = cleanLines(task.notes);
  out.push({
    id: "edit",
    op: "tasks.edit",
    label: "Edit",
    question: `Change ${lbl}?`,
    writeKind: "tasks.edit",
    version,
    fields: [
      { ...text("title", "Title", task.title), required: true, maxLength: TASK_LIMITS.title },
      { name: "status", label: "Status", kind: "select", defaultValue: task.status, options: TASK_STATUSES.map((s) => ({ value: s, label: s })) },
      kindField(task.kind),
      priorityField(task.priority),
      ...repoField(has.repos ?? [], sanitizeTaskText(task.repo, 120)),
      text("due", "Due", task.due ?? "", "YYYY-MM-DD"),
      text("waiting_on", "Waiting for", task.waitingOn, "Who or what"),
      text("area", "Area", task.area),
      text("assignee", "Assignee", task.assignee),
      { name: "notes", label: "Notes", kind: "textarea", maxLength: TASK_LIMITS.notes, ...(notes ? { defaultValue: notes } : {}) },
    ],
  });
  const subtasks = has.subtasks ?? [];
  out.push({
    id: "subtasks",
    op: "tasks.subtasks",
    label: "Subtasks",
    question: "One on each line. An x in the brackets means it's done.",
    writeKind: "tasks.subtasks",
    version: subtasksVersion(subtasks),
    fields: [{ name: "list", label: "Subtasks", kind: "textarea", maxLength: BLOCK_LIMITS.maxTextarea, placeholder: "- [ ] The first step", ...(subtasks.length ? { defaultValue: subtasksText(subtasks) } : {}) }],
  });
  if (isOpenTask(task)) {
    const after = has.after ?? [];
    const name = (t: TaskRecord) => { const l = taskLabel(t.id, t.kind); return `${l} ${sanitizeTaskText(t.title, 80, "")}`.trim(); };
    const options = [
      ...after.map((t) => ({ value: `drop-${t.id}`, label: `Stop waiting for ${name(t)}` })),
      ...(has.others ?? []).map((t) => ({ value: `wait-${t.id}`, label: name(t) })),
    ].slice(0, BLOCK_LIMITS.maxActionOptions);
    if (options.length > 0) {
      out.push({
        id: "after",
        op: "tasks.after",
        label: "Wait for a task",
        question: `What does ${lbl} have to wait for?`,
        writeKind: "tasks.after",
        version,
        fields: [{ name: "task", label: "Task", kind: "select", defaultValue: options[0]!.value, options }],
      });
    }
    out.push({ id: "top", op: "tasks.top", label: "Put first", question: `Put ${lbl} first in your own order?`, writeKind: "tasks.order", version });
  }
  const hasActiveRun = run?.status === "starting" || run?.status === "running";
  if (!task.private && task.repo && rexEnabled && isOpenTask(task) && !hasActiveRun) {
    out.push({
      id: "start-agent",
      op: "tasks.start_agent",
      label: "Start agent",
      question: `Launch an agent on ${lbl} in ${task.repo}?`,
      writeKind: "tasks.start",
      version,
      tone: "accent",
      fields: [
        { name: "harness", label: "Harness", kind: "select", defaultValue: harnesses[0] ?? "codex", options: harnesses.map((h) => ({ value: h, label: h })) },
      ],
    });
  }
  return out;
}

export function parseTaskFlags(tokens: readonly string[]): TaskFilter | undefined {
  const filter: TaskFilter = {};
  for (let i = 0; i < tokens.length; i += 2) {
    const flag = tokens[i];
    const val = tokens[i + 1];
    if (!val) return undefined;
    if (flag === "--status" && isTaskStatus(val)) filter.status = val;
    else if (flag === "--kind" && isTaskKind(val)) filter.kind = val;
    else if (flag === "--stage" && isTaskStage(val)) filter.stage = val;
    else if (flag === "--sort" && isTaskSort(val)) filter.sort = val;
    else if (flag === "--limit" && /^(?:[1-9][0-9]?|100)$/.test(val)) filter.limit = Number(val);
    else return undefined;
  }
  return filter;
}
