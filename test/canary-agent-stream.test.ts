import assert from "node:assert/strict";
import { test } from "node:test";
import { agentStreamBlock, projectAgentPack, type AgentSessionRecord } from "../src/canary/agents.ts";
import { blocksToText, validateBlocks, type StreamBlock } from "../src/canary/blocks.ts";
import { liveScript } from "../src/canary/live-client.ts";
import { plain } from "../src/canary/model.ts";
import { workspace, type View } from "../src/canary/pack.ts";
import { renderTerminalBlocks } from "../src/canary/render-terminal.ts";
import { renderWorkspacePage } from "../src/canary/view.ts";

const home = (): View[] => [
  { command: "now", title: "Now", summary: "Now", layout: "overview", sections: [] },
  { command: "today", title: "Today", summary: "Today", layout: "overview", sections: [] },
];

test("validateBlocks enforces stream block schema, limits, and XSS-safe text", () => {
  const valid: StreamBlock = {
    kind: "stream",
    id: "agent-s1",
    title: "Live transcript",
    status: "live",
    entries: [
      { id: "t1", role: "user", label: "You", text: "Fix bug\nin header" },
      { id: "t2", role: "assistant", label: "Claude", text: "<script>alert(1)</script>", tone: "accent" },
    ],
  };
  const checked = validateBlocks([valid]);
  assert.equal(checked.length, 1);
  assert.throws(() => validateBlocks([{ ...valid, status: "bogus" }]), /Invalid stream status/);
  assert.throws(() => validateBlocks([{ ...valid, entries: [{ id: "e1", role: "invalid", text: "x" }] }]), /Invalid stream role/);
  assert.throws(() => validateBlocks([{ ...valid, entries: [{ id: "e1", role: "user", text: "x".repeat(2001) }] }]), /exceeds 2000/);
  assert.throws(() => validateBlocks([{ ...valid, entries: [{ id: "dup", role: "user", text: "a" }, { id: "dup", role: "assistant", text: "b" }] }]), /Duplicate stream entry id/);
});

test("Agents detail pane renders escaped live stream across Workspace, Terminal, CLI, and JSON", () => {
  const session: AgentSessionRecord = {
    sessionId: "sess-live",
    repo: "owner/app",
    intent: "issue",
    targetRef: "#676",
    harness: "claude",
    state: "working",
    pane: "%9",
    title: "Build stream block",
    updatedAt: 1_767_000_000_000,
    turns: [
      { id: "u1", role: "user", label: "You", text: "Add live streaming", at: 1_767_000_000_000 },
      { id: "a1", role: "assistant", label: "Claude", text: "Done <img src=x onerror=alert(1)>", at: 1_767_000_005_000, tone: "ok" },
    ],
  };
  const block = agentStreamBlock(session);
  assert.equal(block.status, "live");
  assert.equal(block.entries.length, 2);

  const { pack } = projectAgentPack([session]);
  const views = workspace("T", [pack], home);
  const detail = views.get("packs agents show sess-live")!;

  const wsHtml = String(renderWorkspacePage(views, detail, false, false, "packs agents"));
  assert.match(wsHtml, /class="cx-stream"/);
  assert.match(wsHtml, /data-stream-id="agent-sess-live"/);
  assert.match(wsHtml, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(wsHtml, /<img src=x/);
  assert.doesNotMatch(wsHtml, /\sstyle="/i);

  const termHtml = String(renderTerminalBlocks(detail.blocks!, (c) => `/?q=${c}`, "packs agents"));
  assert.match(termHtml, /Live transcript/);
  assert.match(termHtml, /Add live streaming/);

  const cliText = blocksToText(detail.blocks!).join("\n");
  assert.match(cliText, /LIVE TRANSCRIPT \(live\)/);
  assert.match(cliText, /\[You\] Add live streaming/);

  const plainOut = plain(detail);
  assert.match(plainOut, /Build stream block/);
  assert.doesNotThrow(() => JSON.stringify(detail));
});

test("liveScript preserves smart auto-tail state for stream logs across SSE updates", () => {
  assert.match(liveScript, /cx-stream-log\[data-stream-id\]/);
  assert.match(liveScript, /atBottom/);
  assert.match(liveScript, /scrollHeight/);
  assert.match(liveScript, /scrollTop/);
});
