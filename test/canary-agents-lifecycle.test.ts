import assert from "node:assert/strict";
import { test } from "node:test";
import { recentActions } from "../src/actions/deploys.ts";
import type { InteractiveTask } from "../src/bridge/rex.ts";
import {
  classifyAgentAction,
  guardInteractiveLaunch,
  normalizeAgentState,
  projectAgentPack,
  type AgentSessionRecord,
} from "../src/canary/agents.ts";
import { plain } from "../src/canary/model.ts";
import { workspace } from "../src/canary/pack.ts";
import { projectHomeViews } from "../src/canary/projections.ts";
import { renderWorkspacePage } from "../src/canary/view.ts";
import { openDb } from "../src/db.ts";

const sha1 = "a".repeat(40);
const sha2 = "b".repeat(40);

function sampleSessions(): AgentSessionRecord[] {
  return [
    { sessionId: "s-ended", repo: "owner/web", intent: "session", harness: "claude", state: "ended", title: "Old run", updatedAt: 100 },
    { sessionId: "s-disc", repo: "owner/web", intent: "issue", targetRef: "#12", harness: "codex", state: "disconnected", title: "Moved pane", updatedAt: 200 },
    { sessionId: "s-idle", repo: "owner/web", worktree: "wt-a", intent: "review", targetRef: "#42", headSha: sha1, harness: "agy", state: "idle", pane: "pane:42", title: "Review PR 42", updatedAt: 300 },
    { sessionId: "s-work", repo: "owner/web", intent: "session", harness: "claude", state: "working", pane: "pane:work", title: "Building feature", updatedAt: 400 },
    { sessionId: "s-wait", repo: "owner/web", intent: "issue", targetRef: "#7", harness: "codex", state: "needs_input", pane: "pane:wait", title: "Waiting on approval", updatedAt: 500 },
  ];
}

test("normalizeAgentState and projectAgentPack distinguish every state and prioritize needs_input in Now", () => {
  assert.equal(normalizeAgentState({ live: false, hasPane: true, status: "waiting" }), "ended");
  assert.equal(normalizeAgentState({ live: true, hasPane: false, status: "busy" }), "disconnected");
  assert.equal(normalizeAgentState({ live: true, hasPane: true, connected: false, status: "idle" }), "disconnected");
  assert.equal(normalizeAgentState({ live: true, hasPane: true, status: "waiting" }), "needs_input");
  assert.equal(normalizeAgentState({ live: true, hasPane: true, status: "busy" }), "working");
  assert.equal(normalizeAgentState({ live: true, hasPane: true, status: "idle" }), "idle");
  for (const status of ["unknown", undefined, "shell"]) {
    assert.equal(normalizeAgentState({ live: true, hasPane: true, status }), "unknown", "what Rex didn't say isn't idle");
  }

  const sessions = sampleSessions();
  const { pack, contribution } = projectAgentPack(sessions);
  const views = workspace("Agents", [pack], () => {
    const home = projectHomeViews([contribution], { now: 1000, timeZone: "UTC" });
    return [home.now, home.today, home.needs];
  });

  // needs_input ranks first in Now / Needs.
  assert.equal(views.get("needs")!.sections[0].rows[0].title, "Waiting on approval");
  assert.equal(views.get("needs")!.sections[0].rows[1].title, "Moved pane");

  // Renders cleanly in Workspace HTML, mobile sheet inspector, Terminal, and CLI.
  const pageHtml = String(renderWorkspacePage(views, views.get("packs agents")!, false));
  assert.match(pageHtml, /Needs input/);
  assert.match(pageHtml, /Disconnected/);
  assert.match(pageHtml, /Ended/);

  const endedDetail = String(renderWorkspacePage(views, views.get("packs agents show s-ended")!, false, false, "packs agents"));
  assert.match(endedDetail, /Process has ended and cannot be resumed\./);
  assert.match(endedDetail, /id="cx-sheet"/);

  const cli = plain(views.get("packs agents")!);
  assert.match(cli, /Waiting on approval/);
  assert.doesNotMatch(cli, /bash -c|rm -rf/);
});

test("classifyAgentAction prevents duplicate starts, disables dead resumes, and honors controlEnabled", () => {
  const sessions = sampleSessions();

  assert.equal(
    classifyAgentAction({ kind: "session", repo: "owner/web", cwd: "/wt" }, sessions, { controlEnabled: false }).mode,
    "blocked",
  );
  assert.equal(
    classifyAgentAction({ kind: "existing", repo: "owner/web", cwd: "/wt", sessionId: "s-ended" }, sessions).mode,
    "blocked",
  );
  assert.equal(
    classifyAgentAction({ kind: "existing", repo: "owner/web", cwd: "/wt", sessionId: "s-disc" }, sessions).mode,
    "blocked",
  );
  // Same PR & matching headSha -> resume existing pane (prevents duplicate start).
  const dupReview = classifyAgentAction(
    { kind: "review", repo: "owner/web", cwd: "/wt", number: 42, head: sha1 },
    sessions,
  );
  assert.equal(dupReview.mode, "resume");
  assert.equal(dupReview.pane, "pane:42");
  // Different headSha -> start fresh review.
  const newReview = classifyAgentAction(
    { kind: "review", repo: "owner/web", cwd: "/wt", number: 42, head: sha2 },
    sessions,
  );
  assert.equal(newReview.mode, "start");
});

test("guardInteractiveLaunch never starts a second agent after focus failure and logs every attempt", async () => {
  const db = openDb().DB;
  const calls: InteractiveTask[] = [];
  const base = {
    owners: "owner",
    enabledHarnesses: ["claude", "codex"] as const,
    controlEnabled: true,
    db,
    loadSessions: async () => sampleSessions(),
  };

  // Focus/resume failure must NEVER fall back to starting a second agent.
  const focusFail = await guardInteractiveLaunch({
    ...base,
    target: { kind: "review", repo: "owner/web", cwd: "/wt", number: 42, head: sha1 },
    agent: "claude",
    interactive: async (_repo, _cwd, task) => {
      calls.push(task);
      throw new Error("pane moved");
    },
  });
  assert.equal(focusFail.ok, false);
  if (!focusFail.ok) assert.equal(focusFail.reason, "focus_failed");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].kind, "resume");

  // Unauthorized owner rejected before calling Rex.
  const badOwner = await guardInteractiveLaunch({
    ...base,
    target: { kind: "session", repo: "stranger/repo", cwd: "/wt" },
    agent: "claude",
    interactive: async () => { calls.push({ kind: "session", agent: "claude" }); },
  });
  assert.equal(badOwner.ok, false);
  if (!badOwner.ok) assert.equal(badOwner.reason, "unauthorized_repo");
  assert.equal(calls.length, 1);

  // Ended session cannot be resumed.
  const dead = await guardInteractiveLaunch({
    ...base,
    target: { kind: "existing", repo: "owner/web", cwd: "/wt", sessionId: "s-ended" },
    agent: "claude",
    interactive: async () => { calls.push({ kind: "session", agent: "claude" }); },
  });
  assert.equal(dead.ok, false);
  if (!dead.ok) assert.equal(dead.reason, "not_resumable");

  // Fresh issue start succeeds and logs ok=1.
  const started = await guardInteractiveLaunch({
    ...base,
    target: { kind: "issue", repo: "owner/web", cwd: "/wt", number: 99 },
    agent: "codex",
    interactive: async (_repo, _cwd, task) => { calls.push(task); },
  });
  assert.equal(started.ok, true);
  if (started.ok) assert.equal(started.mode, "start");

  const logged = await recentActions(db, 10);
  assert.equal(logged.length, 4);
  assert.equal(logged[0].ok, 1);
  assert.equal(logged[1].ok, 0);
});
