/**
 * Dual-projection canary adapter for the complex Tasks pilot (#666).
 * Projects a single filtered/sorted domain core into list, board, and detail views
 * with typed `OperationSpec` flags, `replaces: ["todo"]`, and strict viewer isolation.
 */
import { type Block, BLOCK_LIMITS, type ColumnGroup, type FieldValue, firstOf, firstRows, type TableRow, type Tone } from "../blocks.ts";
import type { Pack, Entry, View } from "../pack.ts";
import type { TasksEngine } from "./engine.ts";
import {
  STAGE_LABEL,
  TASK_STAGES,
  filterAndSortTasks,
  isOpenTask,
  sanitizeTaskText,
  stageOfTask,
  taskLabel,
  visibleToViewer,
  type TaskFilter,
  type TaskRecord,
  type TaskRunRecord,
  type TaskStage,
} from "./model.ts";
import { TASKS_OPERATIONS, parseTaskFlags, taskDetailActions, taskPageActions } from "./operations.ts";

export { TASKS_OPERATIONS };

export type TasksProjectionInput = {
  tasks: readonly TaskRecord[];
  runs?: readonly TaskRunRecord[];
  blockedIds?: ReadonlySet<number>;
  viewer: string | null | undefined;
  shortcut?: string;
  rexEnabled?: boolean;
  harnesses?: readonly string[];
  /** The repos a new task can be for; the form doesn't ask without any. */
  repos?: readonly string[];
  now?: number;
  /** Optional standalone `tasks.wasm` attachment for privacy, filtering, sorting, and stage counts. */
  tasksEngine?: TasksEngine;
};

const STAGE_TONE: Record<TaskStage, Tone> = {
  review: "warn",
  running: "accent",
  ready: "neutral",
  blocked: "bad",
  inbox: "neutral",
  done: "ok",
};

const PRIORITY_TONE: Record<string, Tone> = {
  urgent: "bad",
  high: "warn",
  normal: "neutral",
  low: "neutral",
};

function summaryBlocks(
  tasks: readonly TaskRecord[],
  runs: ReadonlyMap<number, TaskRunRecord>,
  blockedIds: ReadonlySet<number>,
): Block[] {
  const count = (s: TaskStage) => tasks.filter((t) => stageOfTask(t, runs.get(t.id), blockedIds.has(t.id)) === s).length;
  const openCount = tasks.filter((t) => isOpenTask(t)).length;
  const privateCount = tasks.filter((t) => t.private).length;
  return [
    {
      kind: "metrics",
      title: "Task flow",
      items: [
        { label: "Open", value: String(openCount) },
        { label: "Review", value: String(count("review")), tone: count("review") > 0 ? "warn" : "neutral" },
        { label: "Running", value: String(count("running")), tone: count("running") > 0 ? "accent" : "neutral" },
        { label: "Blocked", value: String(count("blocked")), tone: count("blocked") > 0 ? "bad" : "neutral" },
        ...(privateCount > 0 ? [{ label: "Private", value: String(privateCount) }] : []),
      ],
    },
    {
      kind: "bar",
      title: "Stages",
      segments: (["review", "running", "ready", "blocked", "inbox"] as const).map((s) => ({
        label: STAGE_LABEL[s],
        value: count(s),
        tone: STAGE_TONE[s],
        command: `packs tasks board --stage ${s}`,
      })),
    },
  ];
}

export function tasksPack(input: TasksProjectionInput): Pack {
  const blockedIds = input.blockedIds ?? new Set<number>();
  const rexEnabled = input.rexEnabled !== false;
  const harnesses = input.harnesses?.length ? input.harnesses : ["codex", "claude", "agy"];
  const visible = input.tasks.filter((t) => visibleToViewer(t, input.viewer));
  const visibleIds = new Set(visible.map((t) => t.id));
  const runMap = new Map<number, TaskRunRecord>();
  for (const r of input.runs ?? []) if (visibleIds.has(r.taskId)) runMap.set(r.taskId, r);
  const wasmTasks = input.tasksEngine && typeof input.tasksEngine.queryTasks === "function" ? input.tasksEngine : undefined;
  const queryRows = wasmTasks
    ? input.tasks.map((t) => ({
        id: t.id,
        kind: t.kind,
        status: t.status,
        priority: t.priority,
        due: t.due,
        private: t.private,
        createdBy: t.createdBy,
        updatedAt: t.updatedAt,
        runStatus: runMap.get(t.id)?.status ?? "",
        blocked: blockedIds.has(t.id),
      }))
    : undefined;
  const runQuery = (filter: TaskFilter) =>
    wasmTasks && queryRows
      ? wasmTasks.queryTasks(queryRows, { viewer: input.viewer, ...filter })
      : undefined;
  const filterSort = (filter: TaskFilter): TaskRecord[] => {
    const res = runQuery(filter);
    return res
      ? res.rows.map((r) => input.tasks[r.index])
      : filterAndSortTasks(visible, runMap, blockedIds, filter, input.viewer);
  };
  const baseCounts = runQuery({ sort: "priority" })?.counts;

  const buildRows = (items: readonly TaskRecord[]): TableRow[] =>
    items.map((t) => {
      const lbl = taskLabel(t.id, t.kind);
      const stage = stageOfTask(t, runMap.get(t.id), blockedIds.has(t.id));
      return {
        id: lbl,
        command: `packs tasks show ${lbl}`,
        cells: {
          id: lbl,
          title: sanitizeTaskText(t.title, 120, lbl),
          stage: STAGE_LABEL[stage],
          priority: t.priority,
          repo: sanitizeTaskText(t.repo, 80, "—"),
          due: t.due ?? "—",
        },
        tones: { stage: STAGE_TONE[stage], priority: PRIORITY_TONE[t.priority] ?? "neutral" },
      };
    });

  const taskTabsBlock = (mode: "list" | "board", activeStage?: TaskStage): Block => {
    const count = (s: TaskStage) => visible.filter((t) => stageOfTask(t, runMap.get(t.id), blockedIds.has(t.id)) === s).length;
    const openCount = visible.filter((t) => isOpenTask(t)).length;
    return {
      kind: "tabs",
      title: "Task views",
      items: [
        { label: "List", command: "packs tasks", count: openCount, active: mode === "list" && !activeStage },
        { label: "Board", command: "packs tasks board", count: openCount, active: mode === "board" && !activeStage },
        ...(["review", "running", "ready", "blocked", "inbox"] as const).map((s) => ({
          label: STAGE_LABEL[s],
          command: `packs tasks board --stage ${s}`,
          count: count(s),
          active: activeStage === s,
          tone: STAGE_TONE[s],
        })),
      ],
    };
  };

  const buildListBlocks = (items: readonly TaskRecord[]): Block[] => [
    taskTabsBlock("list"),
    ...summaryBlocks(visible, runMap, blockedIds),
    {
      kind: "table",
      ...firstRows("Tasks", buildRows(items)),
      columns: [
        { key: "id", label: "ID", priority: "primary" },
        { key: "title", label: "Title", priority: "primary" },
        { key: "stage", label: "Stage", priority: "primary" },
        { key: "priority", label: "Priority", priority: "secondary" },
        { key: "repo", label: "Repo", priority: "secondary" },
        { key: "due", label: "Due", priority: "secondary" },
      ],
      empty: "No matching tasks.",
    },
  ];

  const buildBoardView = (command: string, filter: TaskFilter): View => {
    const stages = filter.stage ? [filter.stage] : TASK_STAGES;
    const filtered = filterSort({ ...filter, includeClosed: !filter.stage || filter.stage === "done" });
    const columns: ColumnGroup[] = stages.map((stage) => {
      const inStage = filtered.filter((t) => stageOfTask(t, runMap.get(t.id), blockedIds.has(t.id)) === stage);
      const shown = firstOf(STAGE_LABEL[stage], inStage, BLOCK_LIMITS.maxColumnItems);
      return {
        title: shown.title,
        empty: `No ${STAGE_LABEL[stage].toLowerCase()} tasks.`,
        items: shown.items.map((t) => {
          const lbl = taskLabel(t.id, t.kind);
          return {
            id: lbl,
            title: sanitizeTaskText(t.title, 120, lbl),
            note: `${lbl} · ${t.priority}${t.repo ? ` · ${sanitizeTaskText(t.repo, 60)}` : ""}`,
            tone: STAGE_TONE[stage],
            command: `packs tasks show ${lbl}`,
          };
        }),
      };
    });
    return {
      command,
      title: "Tasks",
      summary: filter.stage ? `${STAGE_LABEL[filter.stage]} · ${filtered.length} tasks` : `Board · ${filtered.length} tasks`,
      layout: "board",
      pack: "tasks",
      sections: columns.map((c) => ({ title: c.title, rows: c.items.map((i) => ({ title: i.title, note: i.note ?? "", command: i.command, icon: "tasks" as const })) })),
      blocks: [taskTabsBlock("board", filter.stage), ...summaryBlocks(visible, runMap, blockedIds), { kind: "columns", title: "Workflow stages", columns }],
      actions: taskPageActions(input.repos),
    };
  };

  const openSorted = filterSort({ sort: "priority" });
  const blockedCount = baseCounts
    ? baseCounts.blocked
    : visible.filter((t) => stageOfTask(t, runMap.get(t.id), blockedIds.has(t.id)) === "blocked").length;
  const reviewCount = baseCounts
    ? baseCounts.review
    : visible.filter((t) => stageOfTask(t, runMap.get(t.id), blockedIds.has(t.id)) === "review").length;
  const entries: Entry[] = visible.map((t) => {
    const lbl = taskLabel(t.id, t.kind);
    const run = runMap.get(t.id);
    const stage = stageOfTask(t, run, blockedIds.has(t.id));
    const cleanNotes = t.notes
      .replace(/\r\n/g, "\n")
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "")
      .trim()
      .slice(0, 6000);
    const properties: FieldValue[] = [
      { label: "Kind", value: t.kind.toUpperCase(), mono: true },
      { label: "Status", value: t.status },
      { label: "Stage", value: STAGE_LABEL[stage], tone: STAGE_TONE[stage] },
      { label: "Priority", value: t.priority, tone: PRIORITY_TONE[t.priority] ?? "neutral" },
      { label: "Repo", value: sanitizeTaskText(t.repo, 80, "—"), mono: true },
      { label: "Due", value: t.due ?? "—" },
      { label: "Visibility", value: t.private ? "Private" : "Shared" },
      { label: "Run", value: run ? `${run.status}${run.agent ? ` · ${sanitizeTaskText(run.agent, 40)}` : ""}` : "None" },
    ];
    return {
      id: lbl,
      title: sanitizeTaskText(t.title, 120, lbl),
      note: `${lbl} · ${STAGE_LABEL[stage]} · ${t.priority}`,
      group: STAGE_LABEL[stage],
      detail: sanitizeTaskText(t.notes || `${t.kind.toUpperCase()} · ${t.status}`, 240),
      detailNote: t.private ? "Private" : lbl,
      properties,
      ...(cleanNotes
        ? {
            blocks: [
              { kind: "surface" as const, id: `task-${t.id}-notes`, mount: "markdown" as const, title: "Notes", fallback: cleanNotes },
            ],
          }
        : {}),
      actions: taskDetailActions(t, rexEnabled, harnesses, run),
    };
  });

  const resolveView = (command: string): View | undefined => {
    const words = command.split(" ");
    if (words[0] !== "packs" || words[1] !== "tasks") return undefined;
    if (words[2] === "list") {
      const filter = parseTaskFlags(words.slice(3));
      if (!filter) return undefined;
      const items = filterSort(filter);
      return {
        command,
        title: "Tasks",
        summary: `Showing ${items.length} of ${visible.length}`,
        layout: "list",
        pack: "tasks",
        sections: [{ title: "Tasks", rows: items.map((t) => ({ title: sanitizeTaskText(t.title, 120), note: `${taskLabel(t.id, t.kind)} · ${t.status}`, command: `packs tasks show ${taskLabel(t.id, t.kind)}`, icon: "tasks" as const })) }],
        blocks: buildListBlocks(items),
        actions: taskPageActions(input.repos),
      };
    }
    if (words[2] === "board") {
      const filter = parseTaskFlags(words.slice(3));
      if (!filter || filter.status || filter.kind || filter.sort || filter.limit !== undefined) return undefined;
      return buildBoardView(command, filter);
    }
    return undefined;
  };

  return {
    id: "tasks",
    name: "Tasks",
    icon: "tasks",
    shortcut: input.shortcut ?? "t",
    about: "Scoped tasks, bugs, decisions, and agent handoffs replacing My list.",
    summary: `${openSorted.length} open`,
    badge: {
      text: String(openSorted.length),
      tone: blockedCount > 0 ? "bad" : reviewCount > 0 ? "warn" : "neutral",
    },
    replaces: ["todo"],
    operations: TASKS_OPERATIONS,
    resolveView,
    layout: "list",
    entries,
    page: { blocks: buildListBlocks(openSorted), actions: taskPageActions(input.repos) },
  };
}
