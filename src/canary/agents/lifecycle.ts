/**
 * Interactive agent lifecycle visibility & safe Rex launch guards (#649).
 *
 * Distinguishes working, needs_input, idle, disconnected, and ended sessions;
 * prevents duplicate starts and silent fallbacks to autonomous execution;
 * never streams raw terminal output or exposes arbitrary shell commands.
 */
import { logAction } from "../../actions/deploys.ts";
import type { InteractiveTask, RexSessionName } from "../../bridge/rex.ts";
import type { D1 } from "../../db.ts";
import { owns } from "../../owners.ts";
import { type ActionDescriptor, BLOCK_LIMITS, type TableRow } from "../blocks.ts";
import type { Pack, Entry } from "../pack.ts";
import { plain } from "../pack-ui.ts";
import type { AttentionItem, PackContribution } from "../projections.ts";
import { agentStreamBlock } from "./stream.ts";
import {
  AGENT_STATE_LABEL,
  AGENT_STATE_ORDER,
  AGENT_STATE_TONE,
  type AgentActionDecision,
  type AgentHarness,
  type AgentLifecycleState,
  type AgentSessionRecord,
  type LaunchResult,
  type LaunchTarget,
  type RexChoice,
} from "./types.ts";

const REPO_RE = /^[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+$/i;
const ALLOWED_HARNESSES = new Set<string>(["codex", "claude", "agy"]);

function isSafeCwd(cwd: string): boolean {
  return cwd.startsWith("/") && !cwd.includes("..") && !/[\x00-\x1f\r\n]/.test(cwd);
}

/** Normalize raw session status flags into one of the lifecycle states: what nobody said is unknown, never idle. */
export function normalizeAgentState(opts: {
  status?: string;
  live: boolean;
  hasPane: boolean;
  connected?: boolean;
}): AgentLifecycleState {
  if (!opts.live) return "ended";
  if (opts.connected === false || !opts.hasPane) return "disconnected";
  if (opts.status === "waiting" || opts.status === "needs_input") return "needs_input";
  if (opts.status === "busy" || opts.status === "working") return "working";
  return opts.status === "idle" ? "idle" : "unknown";
}

function findResumableMatch(
  target: LaunchTarget,
  sessions: readonly AgentSessionRecord[],
): AgentSessionRecord | undefined {
  if (target.kind === "existing") {
    return sessions.find((s) => s.sessionId === target.sessionId && s.repo === target.repo);
  }
  const ref = target.kind === "issue" || target.kind === "review" ? `#${target.number}` : undefined;
  return sessions.find((s) => {
    if (s.repo !== target.repo || !s.pane) return false;
    if (s.state === "ended" || s.state === "disconnected") return false;
    if (s.intent !== target.kind) return false;
    if (ref && s.targetRef !== ref) return false;
    if (target.kind === "review" && s.headSha?.toLowerCase() !== target.head.toLowerCase()) return false;
    return true;
  });
}

/** Classify whether an action starts a new session, returns to an existing pane, or is blocked. */
export function classifyAgentAction(
  target: LaunchTarget,
  sessions: readonly AgentSessionRecord[],
  opts?: { controlEnabled?: boolean },
): AgentActionDecision {
  const version = target.version ?? (target.kind === "review" ? target.head : target.kind);
  if (opts?.controlEnabled === false) {
    return { mode: "blocked", label: "Unavailable", reason: "Rex control is disabled.", version };
  }
  if (target.kind === "existing") {
    const existing = findResumableMatch(target, sessions);
    if (!existing || existing.state === "ended" || existing.state === "disconnected" || !existing.pane) {
      return {
        mode: "blocked",
        label: "Not resumable",
        reason: "Session ended or disconnected. Start a new session instead.",
        version,
      };
    }
    return { mode: "resume", label: "Return to Rex pane", pane: existing.pane, version };
  }
  const active = findResumableMatch(target, sessions);
  if (active?.pane) {
    return {
      mode: "resume",
      label: "Return to active pane",
      reason: "An interactive session is already running for this target.",
      pane: active.pane,
      version: target.kind === "review" ? target.head : active.sessionId,
    };
  }
  const label = target.kind === "review" ? "Start review in Rex"
    : target.kind === "issue" ? "Start work in Rex"
      : "Start session in Rex";
  return { mode: "start", label, version };
}

/** What a session is called, or its id: a name can be empty, and anything at all. */
export const rexName = (s: RexSessionName) => plain(s.label, 80).trim() || plain(s.id, 80);

/** Which Rex session agents run in. Undefined when Rex has told of none. */
export function sessionAction({ choices, chosen, gone }: RexChoice): ActionDescriptor | undefined {
  if (!choices.length) return undefined;
  const twice = (s: RexSessionName) => choices.filter((c) => rexName(c) === rexName(s)).length > 1;
  // More than a list has room for: then its name is written, so each of them can still be chosen.
  const many = choices.length > BLOCK_LIMITS.maxActionOptions;
  return {
    id: "rex-session",
    op: "agents.session",
    label: chosen ? "Change Rex session" : "Choose Rex session",
    question: many ? `Rex has ${choices.length} sessions. Which one should agents run in?` : "Which Rex session should agents run in?",
    writeKind: "agents.session",
    version: "session",
    ...(chosen && !gone ? {} : { tone: "accent" as const }),
    fields: [many ? {
      name: "session",
      label: "Rex session",
      kind: "text",
      required: true,
      placeholder: "Its name or id",
    } : {
      name: "session",
      label: "Rex session",
      kind: "select",
      defaultValue: chosen && !gone ? chosen.id : choices[0]!.id,
      options: choices.map((s) => ({ value: s.id, label: twice(s) ? `${rexName(s)} (${s.id.slice(-6)})` : rexName(s) })),
    }],
  };
}

/** Project agent sessions into a composable Pack and Now/Today PackContribution. */
export function projectAgentPack(
  sessions: readonly AgentSessionRecord[],
  opts?: {
    shortcut?: string;
    controlEnabled?: boolean;
    harnesses?: readonly AgentHarness[];
    defaultRepo?: string;
    /** Where the Rex session is chosen on this page. */
    rex?: RexChoice;
  },
): { pack: Pack; contribution: PackContribution } {
  const controlEnabled = opts?.controlEnabled !== false;
  const harnesses = opts?.harnesses?.length ? opts.harnesses : (["codex", "claude", "agy"] as const);
  const sorted = [...sessions].sort(
    (a, b) =>
      AGENT_STATE_ORDER.indexOf(a.state) - AGENT_STATE_ORDER.indexOf(b.state) ||
      b.updatedAt - a.updatedAt,
  );
  const count = (state: AgentLifecycleState) => sorted.filter((s) => s.state === state).length;

  const entries: Entry[] = sorted.map((s) => {
    const stateLabel = AGENT_STATE_LABEL[s.state];
    const tone = AGENT_STATE_TONE[s.state];
    const resumable = Boolean(s.pane && s.state !== "ended" && s.state !== "disconnected");
    return {
      id: s.sessionId,
      title: s.title,
      note: `${s.repo} · ${s.harness} · ${stateLabel}`,
      group: stateLabel,
      detail: resumable
        ? "Return to the live interactive pane in Rex."
        : s.state === "ended"
          ? "Process has ended and cannot be resumed."
          : "Pane disconnected or moved. Start a new session instead.",
      detailNote: s.harness,
      properties: [
        { label: "Status", value: stateLabel, tone },
        { label: "Repository", value: s.repo, mono: true },
        ...(s.worktree ? [{ label: "Worktree", value: s.worktree, mono: true }] : []),
        { label: "Intent", value: s.intent },
        { label: "Harness", value: s.harness, mono: true },
        ...(s.targetRef ? [{ label: "Target", value: s.targetRef, mono: true, ...(s.targetCommand ? { command: s.targetCommand } : {}) }] : []),
        ...(s.headSha ? [{ label: "Head SHA", value: s.headSha.slice(0, 12), mono: true }] : []),
        {
          label: "Action",
          value: resumable
            ? "Return to pane"
            : opts?.controlEnabled === false
              ? "Rex disabled"
              : s.state === "ended"
                ? "Process has ended and cannot be resumed."
                : "Pane disconnected. Start a new session instead.",
        },
      ],
      blocks: [agentStreamBlock(s)],
      ...(controlEnabled && resumable && s.pane
        ? {
            actions: [{
              id: "resume",
              op: "agents.resume",
              label: "Return to pane",
              question: "Focus this live Rex pane?",
              writeKind: "agents.rex",
              version: s.pane,
              tone: "accent" as const,
            }],
          }
        : {}),
    };
  });

  const rows: TableRow[] = sorted.map((s) => ({
    id: s.sessionId,
    command: `packs agents show ${s.sessionId}`,
    cells: {
      title: s.title,
      repo: s.repo,
      intent: s.intent,
      harness: s.harness,
      state: AGENT_STATE_LABEL[s.state],
    },
    tones: { state: AGENT_STATE_TONE[s.state] },
    summary: `${s.title} · ${s.repo} · ${AGENT_STATE_LABEL[s.state]}`,
  }));

  const rex = opts?.rex;
  const choose = rex && sessionAction(rex);
  const starts: ActionDescriptor[] = controlEnabled && (!rex || (rex.chosen && !rex.gone))
    ? [{
        id: "start-session",
        op: "agents.start",
        label: "Start session",
        question: `Start an interactive agent session in ${opts?.defaultRepo ?? "this repository"}?`,
        writeKind: "agents.rex",
        version: "agents",
        tone: "accent",
        fields: [{
          name: "harness",
          label: "Harness",
          kind: "select",
          defaultValue: harnesses[0] ?? "codex",
          options: harnesses.map((h) => ({ value: h, label: h })),
        }],
      }]
    : [];
  const pageActions = [...starts, ...(choose ? [choose] : [])];

  const pack: Pack = {
    id: "agents",
    name: "Agents",
    icon: "agents",
    shortcut: opts?.shortcut ?? "a",
    about: "Interactive Rex sessions with lifecycle state and safe resume guards.",
    entries,
    page: {
      ...(pageActions.length ? { actions: pageActions } : {}),
      blocks: [
        ...(rex ? [{
          kind: "properties" as const,
          title: "Rex",
          fields: [rex.chosen
            ? { label: "Session", value: rex.gone ? `${rexName(rex.chosen)} (not found in Rex)` : rexName(rex.chosen), ...(rex.gone ? { tone: "warn" as const } : {}) }
            : { label: "Session", value: rex.choices.length ? "Not chosen yet" : "Not chosen yet, and Rex has told of none", tone: "warn" as const }],
        }] : []),
        {
          kind: "metrics",
          title: "Agent lifecycle",
          items: [
            { label: "Needs input", value: String(count("needs_input")), tone: count("needs_input") ? "bad" : "neutral" },
            { label: "Working", value: String(count("working")), tone: count("working") ? "accent" : "neutral" },
            { label: "Idle", value: String(count("idle")), tone: count("idle") ? "ok" : "neutral" },
            { label: "Unknown", value: String(count("unknown")) },
            { label: "Disconnected", value: String(count("disconnected")), tone: count("disconnected") ? "warn" : "neutral" },
            { label: "Ended", value: String(count("ended")) },
          ],
        },
        {
          kind: "table",
          title: "Sessions",
          columns: [
            { key: "title", label: "Session", priority: "primary" },
            { key: "repo", label: "Repo", priority: "secondary" },
            { key: "intent", label: "Intent", priority: "secondary" },
            { key: "harness", label: "Harness", priority: "secondary" },
            { key: "state", label: "State", priority: "primary" },
          ],
          rows,
          empty: "No interactive agent sessions.",
        },
      ],
    },
  };

  const attention: AttentionItem[] = sorted
    .filter((s) => s.state === "needs_input" || s.state === "disconnected" || s.state === "working")
    .map((s) => ({
      id: `agent-${s.sessionId}`,
      kind: s.state === "needs_input" ? "blocked_agent"
        : s.state === "disconnected" ? "pending_decision"
          : "active_work",
      title: s.title,
      note: `${s.repo} · ${s.harness} · ${AGENT_STATE_LABEL[s.state]}`,
      timestamp: s.updatedAt,
      command: `packs agents show ${s.sessionId}`,
      icon: "agents",
    }));

  const contribution: PackContribution = {
    packId: "agents",
    packName: "Agents",
    attention,
  };

  return { pack, contribution };
}

/**
 * Guarded interactive launch: re-checks live sessions right before acting, logs
 * every attempt, and NEVER starts a second agent or autonomous run when focus fails.
 */
export async function guardInteractiveLaunch(opts: {
  target: LaunchTarget;
  agent: string;
  owners: string;
  enabledHarnesses: readonly AgentHarness[];
  controlEnabled: boolean;
  loadSessions: () => Promise<readonly AgentSessionRecord[]>;
  interactive: (repo: string, cwd: string, task: InteractiveTask) => Promise<void>;
  db: D1;
}): Promise<LaunchResult> {
  const { target } = opts;
  const auditTarget = `${target.repo} ${target.kind}`;
  const fail = async (reason: Exclude<LaunchResult, { ok: true }>["reason"], error?: string): Promise<LaunchResult> => {
    await logAction(opts.db, { kind: "agents.rex", target: auditTarget, ok: false, ...(error ? { error } : {}) });
    return { ok: false, reason, ...(error ? { error } : {}) };
  };

  if (!opts.controlEnabled) return fail("control_disabled", "Rex control is disabled.");
  if (!REPO_RE.test(target.repo) || !owns(opts.owners, target.repo.split("/")[0])) {
    return fail("unauthorized_repo", "Repository outside REPO_OWNERS.");
  }
  if (!isSafeCwd(target.cwd)) return fail("invalid_checkout", "Invalid checkout path.");

  const sessions = await opts.loadSessions();
  const decision = classifyAgentAction(target, sessions, { controlEnabled: opts.controlEnabled });
  if (decision.mode === "blocked") {
    return fail("not_resumable", decision.reason);
  }
  if (decision.mode === "resume" && decision.pane) {
    try {
      await opts.interactive(target.repo, target.cwd, { kind: "resume", pane: decision.pane });
      await logAction(opts.db, { kind: "agents.rex", target: auditTarget, ok: true });
      return { ok: true, mode: "resume", pane: decision.pane };
    } catch (err) {
      // Never start a second session or autonomous run after a focus/resume failure.
      return fail("focus_failed", err instanceof Error ? err.message : String(err));
    }
  }
  if (!ALLOWED_HARNESSES.has(opts.agent) || !opts.enabledHarnesses.includes(opts.agent as AgentHarness)) {
    return fail("invalid_harness", "Harness is not enabled.");
  }
  const agent = opts.agent as AgentHarness;
  const task: InteractiveTask = target.kind === "review"
    ? { kind: "review", agent, number: target.number, head: target.head }
    : target.kind === "issue"
      ? { kind: "issue", agent, number: target.number }
      : { kind: "session", agent };
  try {
    await opts.interactive(target.repo, target.cwd, task);
    await logAction(opts.db, { kind: "agents.rex", target: auditTarget, ok: true });
    return { ok: true, mode: "start" };
  } catch (err) {
    return fail("launch_failed", err instanceof Error ? err.message : String(err));
  }
}
