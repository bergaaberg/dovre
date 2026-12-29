/**
 * Validator for declarative `stream` leaf blocks (#676).
 */
import {
  BLOCK_LIMITS,
  type StreamBlock,
  type StreamEntry,
  type StreamRole,
  type StreamStatus,
} from "./types.ts";
import {
  assertId,
  assertOptionalText,
  assertText,
  assertTone,
  isRecord,
} from "./validate-actions.ts";

const VALID_ROLES = new Set<string>(["user", "assistant", "tool", "status"]);
const VALID_STATUS = new Set<string>(["live", "idle", "ended", "unknown"]);
const STREAM_CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;

function assertStreamText(value: unknown, path: string, max: number): string {
  if (typeof value !== "string") throw new Error(`Expected string at ${path}`);
  if (value.length > max) {
    throw new Error(`Stream text exceeds ${max} chars at ${path}`);
  }
  if (STREAM_CONTROL_RE.test(value)) {
    throw new Error(`Stream text contains forbidden control characters at ${path}`);
  }
  return value;
}

export function validateStreamBlock(block: Record<string, unknown>, path: string): StreamBlock {
  const id = assertId(block.id, `${path}.id`);
  const title = assertOptionalText(block.title, BLOCK_LIMITS.maxLabel, `${path}.title`);
  const empty = assertOptionalText(block.empty, BLOCK_LIMITS.maxText, `${path}.empty`);
  if (block.variant !== undefined && block.variant !== "thread") throw new Error(`Invalid stream variant at ${path}.variant`);
  const thread = block.variant === "thread";
  let status: StreamStatus | undefined;
  if (block.status !== undefined) {
    if (typeof block.status !== "string" || !VALID_STATUS.has(block.status)) {
      throw new Error(`Invalid stream status "${String(block.status)}" at ${path}.status`);
    }
    status = block.status as StreamStatus;
  }
  if (!Array.isArray(block.entries) || block.entries.length > BLOCK_LIMITS.maxStreamEntries) {
    throw new Error(`Invalid stream entries at ${path}.entries (max ${BLOCK_LIMITS.maxStreamEntries})`);
  }
  const seen = new Set<string>();
  const entries: StreamEntry[] = block.entries.map((item, i) => {
    const ep = `${path}.entries[${i}]`;
    if (!isRecord(item)) throw new Error(`Expected object at ${ep}`);
    const entryId = assertId(item.id, `${ep}.id`);
    if (seen.has(entryId)) throw new Error(`Duplicate stream entry id "${entryId}" at ${ep}`);
    seen.add(entryId);
    if (typeof item.role !== "string" || !VALID_ROLES.has(item.role)) {
      throw new Error(`Invalid stream role "${String(item.role)}" at ${ep}.role`);
    }
    return {
      id: entryId,
      role: item.role as StreamRole,
      ...(item.label !== undefined ? { label: assertText(item.label, BLOCK_LIMITS.maxLabel, `${ep}.label`) } : {}),
      text: assertStreamText(item.text, `${ep}.text`, thread ? BLOCK_LIMITS.maxThreadText : BLOCK_LIMITS.maxStreamText),
      ...(item.timestamp !== undefined ? { timestamp: assertText(item.timestamp, BLOCK_LIMITS.maxLabel, `${ep}.timestamp`) } : {}),
      ...(item.tone !== undefined ? { tone: assertTone(item.tone, `${ep}.tone`) } : {}),
    };
  });
  return {
    kind: "stream",
    id,
    ...(title !== undefined ? { title } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(thread ? { variant: "thread" as const } : {}),
    entries,
    ...(empty !== undefined ? { empty } : {}),
  };
}
