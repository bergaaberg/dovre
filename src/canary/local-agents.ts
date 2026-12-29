/**
 * Agents on one's own machine: the ones running in a Rex session, starting one in a checkout, and
 * handing one a task. The bridge chooses every command and folder; a page only picks among them.
 */
import { realpath } from "node:fs/promises";
import type { InteractiveTask, rexBridge } from "../bridge/rex.ts";
import type { ActionInput, ActionResult } from "./actions.ts";
import { type AgentHarness, type AgentSessionRecord, mapRexSessionRecord } from "./agents.ts";
import type { CheckoutTarget } from "./host.ts";
import { plain } from "./pack-ui.ts";
import { type RexLaunchRequest, taskLabel, type TasksStore } from "./tasks.ts";

export type AgentBridge = Pick<ReturnType<typeof rexBridge>, "interactive" | "sessions">;

/** How long a pane may take to show up before its task counts as let go. */
const GRACE = 90_000;
/** What the bridge calls the panes it opens: `Dovre <repo> · <target> · <agent> [<key>]`. */
const LABEL = /^Dovre \S+ · (issue|review|task)-([A-Za-z0-9-]{1,40}) · (?:claude|codex|agy) \[[0-9a-f]{12}\]$/;

const targetOf = (label?: string) => {
  const [, kind, id] = LABEL.exec(label ?? "") ?? [];
  if (!kind || !id) return {};
  if (kind === "task") return { intent: "issue" as const, targetRef: id };
  return { intent: kind as "issue" | "review", targetRef: `#${id}` };
};

const why = (err: unknown) => (err instanceof Error ? err.message : "Rex did not answer.");

export function createLocalAgents(o: {
  bridge: AgentBridge;
  installed: readonly AgentHarness[];
  checkouts: readonly CheckoutTarget[];
  tasks: TasksStore;
  /** Whose tasks these are. */
  viewer: string;
  now: () => number;
}) {
  const began = o.now();
  let last: readonly AgentSessionRecord[] = [];

  /** A task is let go when the pane its agent ran in is gone, so it can be started again. */
  async function settle(sessions: readonly AgentSessionRecord[]) {
    const { tasks, runs } = await o.tasks.list(o.viewer);
    for (const run of runs) {
      if (run.status !== "starting" && run.status !== "running") continue;
      const task = tasks.find((t) => t.id === run.taskId);
      if (!task) continue;
      const label = taskLabel(task.id, task.kind);
      const here = sessions.some((s) => s.targetRef === label && s.repo === run.repo.toLowerCase());
      const status = here ? "running" : o.now() - (run.startedAt ?? 0) > GRACE ? "done" : run.status;
      if (status !== run.status) await o.tasks.upsertRun({ ...run, status, updatedAt: o.now() });
    }
  }

  /** Throws when Rex doesn't answer, so the page says that and not that nothing runs. */
  async function load(): Promise<AgentSessionRecord[]> {
    // A pane is called whatever its program likes.
    const sessions = (await o.bridge.sessions()).map((s) => {
      const target = targetOf(s.rexLabel);
      return {
        ...mapRexSessionRecord({ ...s, ...target, title: plain(s.title, 120), updatedAt: s.statusSince ?? began }),
        ...(target.targetRef && !target.targetRef.startsWith("#") ? { targetCommand: `packs tasks show ${target.targetRef}` } : {}),
      };
    });
    last = sessions;
    await settle(sessions);
    return sessions;
  }

  async function open(repo: string, task: InteractiveTask): Promise<ActionResult> {
    const at = o.checkouts.find((c) => c.repo === repo.toLowerCase());
    if (!at) return { ok: false, message: `${repo} isn't checked out here.` };
    try {
      await o.bridge.interactive(at.repo, await realpath(at.cwd), task);
      return { ok: true, message: task.kind === "resume" ? "It's in front in Rex." : `${task.agent} is open in Rex, in ${at.repo}.` };
    } catch (err) {
      return { ok: false, message: why(err) };
    }
  }

  const harnessOf = (name: string | undefined) => o.installed.find((h) => h === name);

  return {
    installed: o.installed,
    load,
    async act(input: ActionInput, active: CheckoutTarget | undefined): Promise<ActionResult> {
      if (input.op === "agents.start") {
        const agent = harnessOf(input.fields.harness);
        if (!agent) return { ok: false, message: "That agent isn't installed here." };
        if (!active) return { ok: false, message: "Choose a repo that's checked out here." };
        return open(active.repo, { kind: "session", agent });
      }
      if (input.op === "agents.resume") {
        const session = last.find((s) => s.pane === input.version && input.command === `packs agents show ${s.sessionId}`);
        if (!session?.pane) return { ok: false, message: "That session is gone." };
        return open(session.repo, { kind: "resume", pane: session.pane });
      }
      return { ok: false, message: "Unknown agent action." };
    },
    /** Hands over the task's own text. Its number is Dovre's, and never an issue's. */
    async launchTask(req: RexLaunchRequest): Promise<{ ok: boolean; message: string }> {
      const agent = harnessOf(req.harness);
      if (!agent) return { ok: false, message: "That agent isn't installed here." };
      return open(req.repo, { kind: "task", id: taskLabel(req.task.id, req.task.kind), prompt: req.prompt, agent });
    },
  };
}
