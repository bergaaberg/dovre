/**
 * Agents on one's own machine: the ones running in a Rex session, starting one in a checkout, and
 * handing one a task. The bridge chooses every command and folder; a page only picks among them.
 */
import { realpath } from "node:fs/promises";
import { type InteractiveTask, type rexBridge, type RexSessionName, takesTools } from "../bridge/rex.ts";
import type { UnreadPane } from "../bridge/rex-activity.ts";
import type { ActionInput, ActionResult } from "./actions.ts";
import { type AgentHarness, type AgentSessionRecord, mapRexSessionRecord, type RexChoice, rexName } from "./agents.ts";
import type { CheckoutTarget } from "./host.ts";
import { plain } from "./pack-ui.ts";
import type { RexSessionChoice } from "./rex-session.ts";
import type { RunKeys } from "./run-keys.ts";
import { type RexLaunchRequest, taskLabel, type TasksStore } from "./tasks.ts";

export type AgentBridge = Pick<ReturnType<typeof rexBridge>, "interactive" | "sessions" | "choices" | "labels">;

/** How long a pane may take to show up before its task counts as let go. */
const GRACE = 90_000;
/** What the bridge calls the panes it opens: `Dovre <repo> · <target> · <agent> [<key>]`. */
const LABEL = /^Dovre (\S+) · (?:session|(issue|review|task)-([A-Za-z0-9-]{1,40})) · (claude|codex|agy) \[[0-9a-f]{12}\]$/;

const targetOf = (label?: string) => {
  const [, , kind, id] = LABEL.exec(label ?? "") ?? [];
  if (!kind || !id) return {};
  if (kind === "task") return { intent: "issue" as const, targetRef: id };
  return { intent: kind as "issue" | "review", targetRef: `#${id}` };
};

const shortName = (repo: string) => repo.split("/")[1]?.toLowerCase();

const record = (raw: Parameters<typeof mapRexSessionRecord>[0], label?: string): AgentSessionRecord => {
  const target = targetOf(label);
  return {
    // A pane is called whatever its program likes.
    ...mapRexSessionRecord({ ...raw, ...target, title: plain(raw.title ?? "", 120) }),
    ...(target.targetRef && !target.targetRef.startsWith("#") ? { targetCommand: `packs tasks show ${target.targetRef}` } : {}),
  };
};

const NOT_CHOSEN = "Choose a Rex session on the Agents page first.";

const why = (err: unknown) => (err instanceof Error ? err.message : "Rex did not answer.");

export function createLocalAgents(o: {
  bridge: AgentBridge;
  /** The Rex session chosen on the Agents page. */
  session: RexSessionChoice;
  installed: readonly AgentHarness[];
  checkouts: readonly CheckoutTarget[];
  tasks: TasksStore;
  /** Whose tasks these are. */
  viewer: string;
  /** Dovre's tools for an agent on a task (`agent-tools.ts`). */
  tools: { url: string; keys: RunKeys; cli?: boolean };
  now: () => number;
}) {
  const { keys } = o.tools;
  const began = o.now();
  let last: readonly AgentSessionRecord[] = [];
  let choices: readonly RexSessionName[] = [];

  /** A pane Rex has but couldn't tell us about: as last seen, or as its label says, and doing who knows what. */
  function unreadSession({ pane, label }: UnreadPane): AgentSessionRecord | undefined {
    const seen = last.find((s) => s.pane === pane);
    if (seen) return { ...seen, state: "unknown" };
    const [, name, , , harness] = LABEL.exec(label ?? "") ?? [];
    const repos = o.checkouts.filter((c) => name && shortName(c.repo) === name.toLowerCase());
    // Two repos of the same name: the label doesn't say whose it is.
    if (repos.length !== 1) return undefined;
    return record({ sessionId: pane.slice("block:".length).toLowerCase(), repo: repos[0]!.repo, harness, rexPane: pane, title: label, updatedAt: began }, label);
  }

  /** A task is let go when the pane its agent ran in is gone, so it can be started again. */
  async function settle(sessions: readonly AgentSessionRecord[], unread: readonly UnreadPane[]) {
    const { tasks, runs } = await o.tasks.list(o.viewer);
    let everywhere: Promise<string[] | undefined> | undefined;
    /** Its pane may be in a session chosen before this one. Undefined when Rex couldn't say. */
    const open = async (label: string, repo: string) => {
      const labels = await (everywhere ??= o.bridge.labels().catch(() => undefined));
      return labels?.some((l) => targetOf(l).targetRef === label && LABEL.exec(l)![1]!.toLowerCase() === shortName(repo));
    };
    for (const run of runs) {
      if (run.status !== "starting" && run.status !== "running") continue;
      const task = tasks.find((t) => t.id === run.taskId);
      if (!task) continue;
      const label = taskLabel(task.id, task.kind);
      // Not being able to look at its pane says nothing about the agent in it.
      if (unread.some((p) => targetOf(p.label).targetRef === label && LABEL.exec(p.label!)![1]!.toLowerCase() === shortName(run.repo))) continue;
      const here = sessions.some((s) => s.targetRef === label && s.repo === run.repo.toLowerCase());
      const status = here ? "running" : o.now() - (run.startedAt ?? 0) > GRACE ? "done" : run.status;
      if (status === "done" && (await open(label, run.repo)) !== false) continue;
      // It may have been handed back while Rex was answering.
      if (status === run.status || !(await o.tasks.moveRun(task.id, [run.status], status))) continue;
      if (status !== "done") continue;
      await keys.end(task.id);
      await o.tasks.log(task.id, `The session with ${run.agent} is closed`, o.viewer);
    }
  }

  /** Throws when Rex doesn't answer, so the page says that and not that nothing runs. */
  async function load(): Promise<AgentSessionRecord[]> {
    choices = await o.bridge.choices();
    if (!o.session.get()) {
      last = [];
      await settle([], []);
      return [];
    }
    const unread: UnreadPane[] = [];
    const read = (await o.bridge.sessions((p) => unread.push(p))).map((s) => record({ ...s, updatedAt: s.statusSince ?? began }, s.rexLabel));
    const sessions = [...read, ...unread.map(unreadSession).filter((s) => s !== undefined)];
    last = sessions;
    await settle(sessions, unread);
    return sessions;
  }

  async function open(repo: string, task: InteractiveTask): Promise<ActionResult & { resumed?: boolean }> {
    const at = o.checkouts.find((c) => c.repo === repo.toLowerCase());
    if (!at) return { ok: false, message: `${repo} isn't checked out here.` };
    try {
      const resumed = (await o.bridge.interactive(at.repo, await realpath(at.cwd), task)) === "resumed";
      return { ok: true, resumed, message: task.kind === "resume" ? "It's in front in Rex." : `${task.agent} is open in Rex, in ${at.repo}.` };
    } catch (err) {
      return { ok: false, message: why(err) };
    }
  }

  /** `fresh`: asks Rex again, and says what it said last when it doesn't answer. */
  async function choice(fresh = false): Promise<RexChoice> {
    if (fresh) choices = await o.bridge.choices().catch(() => choices);
    return shown();
  }
  function shown(): RexChoice {
    const chosen = o.session.get();
    const called = chosen?.label ? choices.filter((s) => s.label === chosen.label) : [];
    const there = chosen && (choices.find((s) => s.id === chosen.id) ?? (called.length === 1 ? called[0] : undefined));
    return { choices, ...(chosen ? { chosen: there ?? chosen, gone: !there } : {}) };
  }

  const harnessOf = (name: string | undefined) => o.installed.find((h) => h === name);

  return {
    installed: o.installed,
    load,
    choice,
    shown,
    async act(input: ActionInput, active: CheckoutTarget | undefined): Promise<ActionResult> {
      if (input.op === "agents.session") {
        const { choices: now } = await choice(true);
        const picked = now.find((s) => s.id === input.fields.session);
        if (!picked) return { ok: false, message: "That Rex session is gone." };
        await o.session.set(picked);
        return { ok: true, message: `Agents now run in ${rexName(picked)}.` };
      }
      if (!o.session.get()) return { ok: false, message: NOT_CHOSEN };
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
      if (!o.session.get()) return { ok: false, message: NOT_CHOSEN };
      const agent = harnessOf(req.harness);
      if (!agent) return { ok: false, message: "That agent isn't installed here." };
      const task = { kind: "task" as const, id: taskLabel(req.task.id, req.task.kind), prompt: req.prompt, agent };
      const still = `${agent} still has ${task.id} open in Rex. Tell it there what's next.`;
      if (!o.tools.cli && !takesTools(agent)) {
        const res = await open(req.repo, task);
        return res.resumed ? { ok: true, message: still } : res;
      }
      const key = await keys.make(req.task.id, agent).catch(() => undefined);
      if (!key) return { ok: false, message: "Dovre couldn't write the file the agent reads its key from." };
      const res = await open(req.repo, { ...task, tools: { url: o.tools.url, keyFile: key.file, ...(o.tools.cli ? { cli: true } : {}) } });
      if (res.ok && !res.resumed) {
        await keys.started(key.id, req.task.id);
        return res;
      }
      await keys.drop(key.id);
      if (!res.ok) return res;
      await keys.again(req.task.id, agent);
      return { ok: true, message: still };
    },
  };
}
