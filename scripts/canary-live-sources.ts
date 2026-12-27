/**
 * Node-only live data loaders for `scripts/canary-live.ts` (#684).
 * Wires real Rex sessions, local Claude/Codex transcript tailing, and live
 * GitHub Actions deploys with safe sample fallbacks and opt-in writes.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { logAction, type Logged } from "../src/actions/deploys.ts";
import type { rexBridge } from "../src/bridge/rex.ts";
import {
  mapRexSessionRecord,
  parseClaudeTranscriptTurns,
  parseCodexTranscriptTurns,
  type AgentSessionRecord,
  type AgentTurnRecord,
} from "../src/canary/agents.ts";
import type { D1 } from "../src/db.ts";
import { tail, transcriptOf } from "../src/sources/claude.ts";
import { loadDeploys, pendingEnvs, reviewDeploy, type Deploy, type Ghe } from "../src/sources/ghe.ts";

export function sampleDeploys(repo: string, now: number): Deploy[] {
  const sha = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
  return [
    {
      id: 9001,
      name: "Deploy production",
      title: "Release canary-2.0.0-rc1",
      actor: "andreas",
      createdAt: new Date(now - 25 * 60_000).toISOString(),
      url: `https://github.com/${repo}/actions/runs/9001`,
      sha: sha.slice(0, 7),
      headSha: sha,
      branch: "dovre-2.0",
      repo,
      envs: [{ id: 1, name: "production" }],
      superseded: [{
        id: 8999,
        name: "Deploy production",
        sha: "0f1e2d3",
        headSha: "0f1e2d3456789012345678901234567890abcdef",
        branch: "dovre-2.0",
        actor: "andreas",
        title: "Previous RC",
        createdAt: new Date(now - 3 * 3600_000).toISOString(),
        url: `https://github.com/${repo}/actions/runs/8999`,
      }],
      more: false,
    },
  ];
}

export function sampleSessions(repo: string, now: number): AgentSessionRecord[] {
  return [
    {
      sessionId: "sess-1",
      title: "Review canary chart renderer",
      intent: "review",
      targetRef: "#670",
      harness: "claude",
      repo,
      state: "needs_input",
      pane: "%1",
      updatedAt: now - 4 * 60_000,
      turns: [
        { id: "s1-1", role: "user", label: "You", text: "Check SVG scaling in render-chart.ts", at: now - 6 * 60_000 },
        { id: "s1-2", role: "tool", label: "read_file", text: "src/canary/render-chart.ts", at: now - 5 * 60_000, tone: "accent" },
        { id: "s1-3", role: "assistant", label: "Claude", text: "Raised `.cx .cx-chart-svg` specificity so `.cx svg` never crushes charts. Ready to run `pnpm check`?", at: now - 4 * 60_000 },
      ],
    },
    {
      sessionId: "sess-2",
      title: "Verify Tasks viewer isolation",
      intent: "issue",
      targetRef: "#666",
      harness: "codex",
      repo,
      state: "working",
      pane: "%2",
      updatedAt: now - 2 * 60_000,
      turns: [
        { id: "s2-1", role: "user", label: "You", text: "Confirm private tasks never leak into shared Now/Today views.", at: now - 3 * 60_000 },
        { id: "s2-2", role: "tool", label: "shell", text: "node --test test/canary-tasks.test.ts", at: now - 2 * 60_000, tone: "accent" },
      ],
    },
  ];
}

function readTranscriptTurns(sessionId: string, harness: string | undefined): AgentTurnRecord[] {
  if (harness === "claude" || !harness) {
    const claudeDir = process.env.CLAUDE_DIR?.trim() || join(homedir(), ".claude");
    const file = transcriptOf(claudeDir, sessionId);
    if (file) {
      try {
        return parseClaudeTranscriptTurns(tail(file, 64_000), 30);
      } catch {
        return [];
      }
    }
  }
  return [];
}

export async function loadLiveSessions(opts: {
  bridge?: ReturnType<typeof rexBridge>;
  primaryRepo: string;
  extraSessions: readonly AgentSessionRecord[];
}): Promise<AgentSessionRecord[]> {
  if (opts.bridge) {
    try {
      const raw = await opts.bridge.sessions();
      const mapped = raw.map((s) =>
        mapRexSessionRecord(s, {
          fallbackRepo: opts.primaryRepo,
          turns: readTranscriptTurns(s.sessionId, s.harness),
        }),
      );
      if (mapped.length > 0) {
        const seen = new Set(mapped.map((s) => s.sessionId));
        return [...opts.extraSessions.filter((s) => !seen.has(s.sessionId)), ...mapped];
      }
    } catch {
      // Fall back to sample sessions when Rex is unreachable.
    }
  }
  return [...opts.extraSessions];
}

export async function loadLiveDeploys(opts: {
  github?: Ghe;
  repos: readonly string[];
  overlay: ReadonlyMap<number, "approved" | "rejected">;
  primaryRepo: string;
}): Promise<Deploy[]> {
  if (opts.github) {
    try {
      const live = await loadDeploys(opts.github, [...opts.repos]);
      return live.filter((d) => !opts.overlay.has(d.id));
    } catch {
      // Fall back to sample deploy when GitHub is unavailable.
    }
  }
  return sampleDeploys(opts.primaryRepo, Date.now()).filter((d) => !opts.overlay.has(d.id));
}

export async function decideLiveDeploy(opts: {
  github?: Ghe;
  db: D1;
  repo: string;
  runId: number;
  approved: boolean;
  overlay: Map<number, "approved" | "rejected">;
  deployLog: Logged[];
  nextLogId: () => number;
}): Promise<{ ok: boolean; message: string }> {
  const state = opts.approved ? "approved" : "rejected";
  const realWrites = process.env.DOVRE_APPROVE_DEPLOYS === "1" && Boolean(opts.github);
  if (realWrites && opts.github) {
    const envIds = await pendingEnvs(opts.github, opts.repo, opts.runId);
    if (envIds.length === 0) return { ok: false, message: `Run #${opts.runId} is no longer waiting for approval.` };
    await reviewDeploy(opts.github, opts.repo, opts.runId, envIds, state, "Decided from Dovre 2.0 canary");
    opts.overlay.set(opts.runId, state);
    await logAction(opts.db, { kind: opts.approved ? "deploy.approve" : "deploy.reject", target: `${opts.repo}#${opts.runId}`, ok: true });
    opts.deployLog.unshift({ id: opts.nextLogId(), at: new Date().toISOString(), kind: opts.approved ? "deploy.approve" : "deploy.reject", target: `${opts.repo}#${opts.runId}`, ok: 1, detail: "Sent to GitHub", error: null });
    return { ok: true, message: `${opts.approved ? "Approved" : "Rejected"} run #${opts.runId} on GitHub.` };
  }
  opts.overlay.set(opts.runId, state);
  opts.deployLog.unshift({ id: opts.nextLogId(), at: new Date().toISOString(), kind: opts.approved ? "deploy.approve" : "deploy.reject", target: `${opts.repo}#${opts.runId}`, ok: 1, detail: "Dry-run in live canary", error: null });
  return { ok: true, message: `Dry-run (set DOVRE_APPROVE_DEPLOYS=1 + GITHUB_TOKEN for live): ${state} run #${opts.runId}.` };
}
