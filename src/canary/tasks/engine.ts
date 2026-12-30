/**
 * Standalone Wasm attachment wrapper for the Tasks pack engine (#723).
 * Uses the shared `createWasmBridge` so `tasks.wasm` stays decoupled from core `resolve.wasm`.
 */
import { createWasmBridge } from "../wasm-bridge.ts";

export type TaskQueryRow = {
  id: number;
  kind: string;
  status: string;
  priority: string;
  due?: string | null;
  private: boolean;
  createdBy: string;
  updatedAt: number;
  runStatus?: string;
  blocked?: boolean;
  /** Its place in one's own order (`TaskRecord.position`). */
  position?: number;
};

export type TaskQueryOptions = {
  viewer?: string | null;
  status?: string;
  kind?: string;
  stage?: string;
  sort?: string;
  limit?: number;
  includeClosed?: boolean;
};

export type TaskStageCounts = {
  open: number;
  review: number;
  running: number;
  ready: number;
  blocked: number;
  inbox: number;
  done: number;
  private: number;
};

export type TaskQueryMatch = {
  index: number;
  stage: string;
};

export type TaskQueryResult = {
  counts: TaskStageCounts;
  rows: TaskQueryMatch[];
};

export type TasksEngine = {
  queryTasks(tasks: readonly TaskQueryRow[], opts: TaskQueryOptions): TaskQueryResult;
};

function clean(value: string | null | undefined): string {
  if (!value) return "";
  return value.replace(/[\r\n\t]+/g, " ").trim();
}

export function encodeTasksPayload(
  tasks: readonly TaskQueryRow[],
  opts: TaskQueryOptions,
): string {
  const viewer = clean(opts.viewer).toLowerCase();
  const limit = opts.limit !== undefined ? String(Math.max(0, Math.floor(opts.limit))) : "";
  const lines = [
    "TASKS",
    `${viewer}\t${clean(opts.status)}\t${clean(opts.kind)}\t${clean(opts.stage)}\t${clean(opts.sort ?? "priority")}\t${limit}\t${opts.includeClosed ? "1" : "0"}`,
  ];
  // Whole numbers, since reading decimals would double what the engine weighs.
  const position = (t: TaskQueryRow) => t.position ?? -t.id;
  const ranks = new Map<number, number>();
  if (opts.sort === "own") for (const p of [...new Set(tasks.map(position))].sort((a, b) => a - b)) ranks.set(p, ranks.size);
  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    const updatedAt = Number.isFinite(t.updatedAt) ? Math.trunc(t.updatedAt) : 0;
    lines.push(
      `T\t${i}\t${Math.trunc(t.id)}\t${clean(t.kind)}\t${clean(t.status)}\t${clean(t.priority)}\t${clean(t.due)}\t${t.private ? "1" : "0"}\t${clean(t.createdBy).toLowerCase()}\t${updatedAt}\t${clean(t.runStatus)}\t${t.blocked ? "1" : "0"}\t${ranks.get(position(t)) ?? 0}`,
    );
  }
  return lines.join("\n");
}

export function parseTasksOutput(raw: string): TaskQueryResult {
  const counts: TaskStageCounts = {
    open: 0,
    review: 0,
    running: 0,
    ready: 0,
    blocked: 0,
    inbox: 0,
    done: 0,
    private: 0,
  };
  const rows: TaskQueryMatch[] = [];
  if (!raw) return { counts, rows };
  for (const line of raw.split("\n")) {
    if (line.startsWith("COUNTS\t")) {
      const p = line.split("\t");
      counts.open = Number(p[1]) || 0;
      counts.review = Number(p[2]) || 0;
      counts.running = Number(p[3]) || 0;
      counts.ready = Number(p[4]) || 0;
      counts.blocked = Number(p[5]) || 0;
      counts.inbox = Number(p[6]) || 0;
      counts.done = Number(p[7]) || 0;
      counts.private = Number(p[8]) || 0;
    } else if (line.startsWith("ROW\t")) {
      const p = line.split("\t");
      const index = Number(p[1]);
      if (Number.isInteger(index) && p[2]) {
        rows.push({ index, stage: p[2] });
      }
    }
  }
  return { counts, rows };
}

export function createTasksEngine(module: WebAssembly.Module): TasksEngine {
  const bridge = createWasmBridge(module);
  return {
    queryTasks: (tasks, opts) => parseTasksOutput(bridge.call(encodeTasksPayload(tasks, opts))),
  };
}
