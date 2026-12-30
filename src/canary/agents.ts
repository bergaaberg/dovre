/**
 * Interactive agent lifecycle visibility & safe Rex launch guards (#649).
 */
export {
  AGENT_STATE_LABEL,
  AGENT_STATE_ORDER,
  AGENT_STATE_TONE,
} from "./agents/types.ts";
export type {
  AgentActionDecision,
  AgentActionMode,
  AgentHarness,
  AgentIntent,
  AgentLifecycleState,
  AgentSessionRecord,
  AgentTurnRecord,
  LaunchResult,
  LaunchTarget,
  RexChoice,
} from "./agents/types.ts";
export { agentStreamBlock } from "./agents/stream.ts";
export {
  mapRexSessionRecord,
  parseClaudeTranscriptTurns,
  parseCodexTranscriptTurns,
} from "./agents/transcript.ts";
export {
  classifyAgentAction,
  guardInteractiveLaunch,
  normalizeAgentState,
  projectAgentPack,
  rexName,
  sessionAction,
} from "./agents/lifecycle.ts";
