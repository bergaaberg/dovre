/**
 * Structured turn-stream projection for `packs agents show <id>` (#676).
 */
import { BLOCK_LIMITS, type StreamBlock, type StreamEntry, type StreamStatus } from "../blocks.ts";
import { AGENT_STATE_LABEL, AGENT_STATE_TONE, type AgentSessionRecord } from "./types.ts";

const STREAM_CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;

function sanitizeStreamText(raw: string): string {
  return raw.replace(STREAM_CONTROL_RE, "").slice(0, BLOCK_LIMITS.maxStreamText);
}

function streamStatusFor(state: AgentSessionRecord["state"]): StreamStatus {
  if (state === "working" || state === "needs_input") return "live";
  if (state === "ended") return "ended";
  if (state === "unknown") return "unknown";
  return "idle";
}

function formatTime(ms: number | undefined): string | undefined {
  if (ms === undefined || !Number.isFinite(ms)) return undefined;
  return new Date(ms).toISOString().slice(11, 19);
}

export function agentStreamBlock(session: AgentSessionRecord): StreamBlock {
  const status = streamStatusFor(session.state);
  const turns = session.turns ?? [];
  const entries: StreamEntry[] = turns.length > 0
    ? turns.slice(-BLOCK_LIMITS.maxStreamEntries).map((t) => ({
        id: t.id,
        role: t.role,
        ...(t.label ? { label: t.label.slice(0, BLOCK_LIMITS.maxLabel) } : {}),
        text: sanitizeStreamText(t.text),
        ...(formatTime(t.at) ? { timestamp: formatTime(t.at) } : {}),
        ...(t.tone ? { tone: t.tone } : {}),
      }))
    : [{
        id: `status-${session.sessionId}`,
        role: "status",
        label: AGENT_STATE_LABEL[session.state],
        text: session.state === "ended"
          ? "Session ended. No buffered turn transcript attached."
          : session.state === "disconnected"
            ? "Pane disconnected. Waiting for reconnection."
          : session.state === "unknown"
            ? "Rex didn't say what this session is doing. Return to its pane to see."
            : `Connected to ${session.harness} (${session.repo}). Waiting for turn output.`,
        timestamp: formatTime(session.updatedAt),
        tone: AGENT_STATE_TONE[session.state],
      }];

  return {
    kind: "stream",
    id: `agent-${session.sessionId}`,
    title: "Live transcript",
    status,
    entries,
    empty: "No agent output yet.",
  };
}
