import type { RexSessionName } from "../../bridge/rex.ts";
import type { StreamRole, Tone } from "../blocks.ts";

export type AgentTurnRecord = {
  id: string;
  role: StreamRole;
  label?: string;
  text: string;
  at?: number;
  tone?: Tone;
};

export type AgentLifecycleState =
  | "working"
  | "needs_input"
  | "idle"
  | "unknown"
  | "disconnected"
  | "ended";

export type AgentIntent = "session" | "issue" | "review";

export type AgentHarness = "codex" | "claude" | "agy";

export type AgentSessionRecord = {
  sessionId: string;
  repo: string;
  worktree?: string;
  intent: AgentIntent;
  targetRef?: string;
  targetCommand?: string;
  harness: AgentHarness;
  state: AgentLifecycleState;
  pane?: string;
  title: string;
  updatedAt: number;
  headSha?: string;
  turns?: readonly AgentTurnRecord[];
};

export type AgentActionMode = "start" | "resume" | "blocked";

export type AgentActionDecision = {
  mode: AgentActionMode;
  label: string;
  reason?: string;
  pane?: string;
  version: string;
};

export type LaunchTarget =
  | { kind: "session"; repo: string; cwd: string; version?: string }
  | { kind: "issue"; repo: string; cwd: string; number: number; version?: string }
  | { kind: "review"; repo: string; cwd: string; number: number; head: string; version?: string }
  | { kind: "existing"; repo: string; cwd: string; sessionId: string; version?: string };

export type LaunchResult =
  | { ok: true; mode: "start" | "resume"; pane?: string }
  | {
      ok: false;
      reason:
        | "control_disabled"
        | "unauthorized_repo"
        | "invalid_harness"
        | "invalid_checkout"
        | "not_resumable"
        | "focus_failed"
        | "launch_failed";
      error?: string;
    };

export const AGENT_STATE_LABEL: Record<AgentLifecycleState, string> = {
  needs_input: "Needs input",
  working: "Working",
  idle: "Idle",
  unknown: "Unknown",
  disconnected: "Disconnected",
  ended: "Ended",
};

export const AGENT_STATE_TONE: Record<AgentLifecycleState, Tone> = {
  needs_input: "bad",
  working: "accent",
  idle: "ok",
  unknown: "neutral",
  disconnected: "warn",
  ended: "neutral",
};

export const AGENT_STATE_ORDER: readonly AgentLifecycleState[] = [
  "needs_input",
  "working",
  "idle",
  "unknown",
  "disconnected",
  "ended",
];

/** The Rex sessions there are, and the one agents run in. `gone`: Rex doesn't have it now. */
export type RexChoice = {
  choices: readonly RexSessionName[];
  chosen?: RexSessionName;
  gone?: boolean;
};
