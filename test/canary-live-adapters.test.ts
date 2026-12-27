import assert from "node:assert/strict";
import { test } from "node:test";
import {
  agentStreamBlock,
  mapRexSessionRecord,
  parseClaudeTranscriptTurns,
  parseCodexTranscriptTurns,
} from "../src/canary/agents.ts";
import { renderStream } from "../src/canary/render-stream.ts";

test("parseClaudeTranscriptTurns parses user, assistant, and tool turns safely", () => {
  const jsonl = [
    "{broken json",
    JSON.stringify({ type: "user", timestamp: "2026-12-27T08:00:00Z", message: { content: "Check the header\u0007 wrapping" } }),
    JSON.stringify({
      type: "assistant",
      timestamp: "2026-12-27T08:00:05Z",
      message: {
        content: [
          { type: "tool_use", name: "read_file", input: { file_path: "src/canary/style/shell.ts" } },
          { type: "text", text: "Found `<script>alert(1)</script>` issue." },
        ],
      },
    }),
  ].join("\n");

  const turns = parseClaudeTranscriptTurns(jsonl, 2);
  assert.equal(turns.length, 2);
  assert.equal(turns[0].role, "tool");
  assert.equal(turns[0].label, "read_file");
  assert.match(turns[0].text, /shell\.ts/);
  assert.equal(turns[1].role, "assistant");
  assert.equal(turns[1].label, "Claude");
  assert.doesNotMatch(JSON.stringify(parseClaudeTranscriptTurns(jsonl)), /\u0007/);
});

test("parseCodexTranscriptTurns handles message, function_call, and event_msg lines", () => {
  const jsonl = [
    "not json at all",
    JSON.stringify({ timestamp: "2026-12-27T09:00:00Z", payload: { type: "message", role: "user", content: [{ text: "Run tests" }] } }),
    JSON.stringify({ timestamp: "2026-12-27T09:00:02Z", payload: { type: "function_call", name: "shell", arguments: "{\"cmd\":\"pnpm check\"}" } }),
    JSON.stringify({ type: "event_msg", timestamp: "2026-12-27T09:00:04Z", payload: { type: "agent_message", message: "All green" } }),
  ].join("\n");

  const turns = parseCodexTranscriptTurns(jsonl);
  assert.equal(turns.length, 3);
  assert.deepEqual(turns.map((t) => t.role), ["user", "tool", "assistant"]);
  assert.equal(turns[2].text, "All green");
});

test("mapRexSessionRecord feeds normalized state and XSS-safe turns into renderStream", () => {
  const turns = parseClaudeTranscriptTurns(
    JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "<img src=x onerror=alert(1)>" }] } }),
  );
  const rec = mapRexSessionRecord(
    { sessionId: "rx-1", repo: "owner/app", title: "Live Rex", harness: "claude", status: "waiting", rexPane: "%4" },
    { turns },
  );
  assert.equal(rec.state, "needs_input");
  const html = String(renderStream(agentStreamBlock(rec)));
  assert.match(html, /data-stream-id="agent-rx-1"/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img src=x/);
});
