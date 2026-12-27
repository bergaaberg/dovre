/**
 * Pure JSONL transcript parsers and Rex session mapping for live agent streaming (#684).
 * Zero Node imports so `workerd` bundling stays clean.
 */
import { BLOCK_LIMITS } from "../blocks.ts";
import { normalizeAgentState } from "./lifecycle.ts";
import type { AgentHarness, AgentIntent, AgentSessionRecord, AgentTurnRecord } from "./types.ts";

const CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;
const HARNESSES = new Set<string>(["codex", "claude", "agy"]);

function cleanText(raw: string): string {
  return raw.replace(CONTROL_RE, "").trim().slice(0, BLOCK_LIMITS.maxStreamText);
}

function parseTs(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return ms;
  }
  return undefined;
}

function summarizeToolInput(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const rec = input as Record<string, unknown>;
  for (const key of ["command", "cmd", "file_path", "path", "pattern", "query"]) {
    if (typeof rec[key] === "string" && rec[key]) return rec[key].slice(0, 180);
  }
  return "";
}

/** Parse Claude Code JSONL transcript lines into bounded `AgentTurnRecord[]`. */
export function parseClaudeTranscriptTurns(jsonl: string, maxTurns = 30): AgentTurnRecord[] {
  const out: AgentTurnRecord[] = [];
  let seq = 1;
  for (const line of jsonl.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }
    const at = parseTs(obj.timestamp);
    const msg = (obj.message && typeof obj.message === "object" ? obj.message : undefined) as Record<string, unknown> | undefined;
    const type = obj.type;
    if (type === "user" && msg) {
      const content = msg.content;
      const text = typeof content === "string"
        ? cleanText(content)
        : Array.isArray(content)
          ? cleanText(content.filter((b): b is { type: string; text: string } => Boolean(b && typeof b === "object" && (b as Record<string, unknown>).type === "text" && typeof (b as Record<string, unknown>).text === "string")).map((b) => b.text).join("\n"))
          : "";
      if (text) out.push({ id: `c-${seq++}`, role: "user", label: "You", text, ...(at ? { at } : {}) });
    } else if (type === "assistant" && msg && Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (!block || typeof block !== "object") continue;
        const b = block as Record<string, unknown>;
        if (b.type === "text" && typeof b.text === "string") {
          const text = cleanText(b.text);
          if (text) out.push({ id: `c-${seq++}`, role: "assistant", label: "Claude", text, ...(at ? { at } : {}) });
        } else if (b.type === "tool_use" && typeof b.name === "string") {
          const detail = summarizeToolInput(b.input);
          const text = cleanText(detail ? `${b.name}: ${detail}` : b.name);
          if (text) out.push({ id: `c-${seq++}`, role: "tool", label: b.name.slice(0, 60), text, ...(at ? { at } : {}), tone: "accent" });
        }
      }
    }
  }
  return out.slice(-Math.max(1, Math.min(maxTurns, BLOCK_LIMITS.maxStreamEntries)));
}

/** Parse Codex rollout JSONL lines into bounded `AgentTurnRecord[]`. */
export function parseCodexTranscriptTurns(jsonl: string, maxTurns = 30): AgentTurnRecord[] {
  const out: AgentTurnRecord[] = [];
  let seq = 1;
  for (const line of jsonl.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }
    const at = parseTs(obj.timestamp);
    const payload = (obj.payload && typeof obj.payload === "object" ? obj.payload : obj) as Record<string, unknown>;
    const pType = payload.type;
    if (pType === "message" && (payload.role === "user" || payload.role === "assistant")) {
      const content = Array.isArray(payload.content) ? payload.content : [];
      const text = cleanText(
        content
          .filter((b): b is { text: string } => Boolean(b && typeof b === "object" && typeof (b as Record<string, unknown>).text === "string"))
          .map((b) => b.text)
          .join("\n"),
      );
      if (text) {
        const isUser = payload.role === "user";
        out.push({ id: `x-${seq++}`, role: isUser ? "user" : "assistant", label: isUser ? "You" : "Codex", text, ...(at ? { at } : {}) });
      }
    } else if (pType === "function_call" && typeof payload.name === "string") {
      const rawArgs = typeof payload.arguments === "string" ? payload.arguments.slice(0, 180) : "";
      const text = cleanText(rawArgs ? `${payload.name}: ${rawArgs}` : payload.name);
      if (text) out.push({ id: `x-${seq++}`, role: "tool", label: payload.name.slice(0, 60), text, ...(at ? { at } : {}), tone: "accent" });
    } else if (obj.type === "event_msg" && typeof payload.message === "string") {
      const role = pType === "user_message" ? "user" : pType === "agent_message" ? "assistant" : undefined;
      if (role) {
        const text = cleanText(payload.message);
        if (text) out.push({ id: `x-${seq++}`, role, label: role === "user" ? "You" : "Codex", text, ...(at ? { at } : {}) });
      }
    }
  }
  return out.slice(-Math.max(1, Math.min(maxTurns, BLOCK_LIMITS.maxStreamEntries)));
}

/** Map a raw Rex session object into a normalized `AgentSessionRecord`. */
export function mapRexSessionRecord(
  raw: {
    sessionId: string;
    repo?: string;
    title?: string;
    harness?: string;
    status?: string;
    rexPane?: string;
    updatedAt?: number;
    worktree?: string;
    intent?: AgentIntent;
    targetRef?: string;
  },
  opts?: { turns?: readonly AgentTurnRecord[]; fallbackRepo?: string },
): AgentSessionRecord {
  const harness: AgentHarness = raw.harness && HARNESSES.has(raw.harness) ? (raw.harness as AgentHarness) : "codex";
  const repo = raw.repo?.trim() || opts?.fallbackRepo || "local/repo";
  const state = normalizeAgentState({
    status: raw.status,
    live: true,
    hasPane: Boolean(raw.rexPane),
    connected: true,
  });
  return {
    sessionId: raw.sessionId,
    repo,
    ...(raw.worktree ? { worktree: raw.worktree } : {}),
    intent: raw.intent ?? "session",
    ...(raw.targetRef ? { targetRef: raw.targetRef } : {}),
    harness,
    state,
    ...(raw.rexPane ? { pane: raw.rexPane } : {}),
    title: raw.title?.trim() || `${harness} session`,
    updatedAt: raw.updatedAt ?? Date.now(),
    ...(opts?.turns?.length ? { turns: opts.turns } : {}),
  };
}
