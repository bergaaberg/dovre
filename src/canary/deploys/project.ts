/**
 * Dual-projection canary adapter for the core `deploys` pack (#662).
 * Projects existing `Deploy` snapshots and `recentActions` logs into `#639`
 * composable blocks, 1C `ActionDescriptor[]`, and `#645` `PackContribution`
 * without touching `src/packs/core/deploys/` or `PACK_API 2.15`.
 */
import type { Logged } from "../../actions/deploys.ts";
import type { Deploy } from "../../sources/ghe.ts";
import type { ActionDescriptor, FieldValue, TableRow } from "../blocks.ts";
import type { CanaryPack, Entry } from "../pack.ts";

export type DeployDecisionOverlay = { state: "approved" | "rejected" };

export type DeployProjectionInput = {
  deploys: readonly Deploy[];
  log?: readonly Logged[];
  decided?: ReadonlyMap<number, DeployDecisionOverlay>;
  approve?: boolean;
  stale?: boolean;
  error?: string | null;
  now?: number;
  shortcut?: string;
};

export function sanitizeText(value: unknown, max: number, fallback = ""): string {
  if (typeof value !== "string") return fallback;
  return value
    .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[<>]/g, "")
    .replace(/\bstyle\s*=/gi, "style:")
    .replace(/\b(?:javascript|data|vbscript)\s*:/gi, "")
    .trim()
    .slice(0, max) || fallback;
}

export function parseTime(iso: string, fallback: number): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : fallback;
}

export function filteredDeploys(
  deploys: readonly Deploy[],
  decided: ReadonlyMap<number, DeployDecisionOverlay>,
): Deploy[] {
  return deploys.map((d) => ({
    ...d,
    superseded: d.superseded.filter((r) => !decided.has(r.id)),
  }));
}

function actionsFor(deploy: Deploy, supersededCount: number): ActionDescriptor[] {
  const repo = sanitizeText(deploy.repo, 120, "repo");
  const workflow = sanitizeText(deploy.name, 100, "workflow");
  const sha = sanitizeText(deploy.sha, 20, deploy.headSha.slice(0, 7));
  const envs = deploy.envs.map((e) => sanitizeText(e.name, 40)).filter(Boolean).join(", ") || "production";
  const actions: ActionDescriptor[] = [
    {
      id: "approve",
      op: "deploys.approve",
      label: "Approve",
      question: `Approve ${repo} ${sha} to ${envs}?`,
      writeKind: "deploy.approve",
      version: deploy.headSha,
      tone: "ok",
    },
    {
      id: "reject",
      op: "deploys.reject",
      label: "Reject",
      question: `Reject ${repo} ${sha}? The run ends without deploying.`,
      writeKind: "deploy.reject",
      version: deploy.headSha,
      tone: "bad",
    },
  ];
  if (supersededCount > 0) {
    actions.push({
      id: "reject-superseded",
      op: "deploys.reject_superseded",
      label: `Reject ${supersededCount}${deploy.more ? "+" : ""} superseded`,
      question: `Reject ${supersededCount}${deploy.more ? "+" : ""} older waiting runs of ${workflow} in ${repo}? This run stays waiting.`,
      writeKind: "deploy.reject-superseded",
      version: deploy.headSha,
      tone: "warn",
    });
  }
  return actions;
}

export function deploysCanaryPack(input: DeployProjectionInput): CanaryPack {
  const decided = input.decided ?? new Map<number, DeployDecisionOverlay>();
  const canApprove = input.approve !== false;
  const deploys = filteredDeploys(input.deploys, decided);
  const log = (input.log ?? []).filter((a) => a.kind.startsWith("deploy."));
  const staleCount = deploys.reduce((n, d) => n + d.superseded.length, 0);
  const waitingCount = deploys.filter((d) => !decided.has(d.id)).length;

  const entries: Entry[] = deploys.map((d) => {
    const decision = decided.get(d.id);
    const repo = sanitizeText(d.repo, 120, "unknown");
    const title = sanitizeText(d.title, 120, `Run ${d.id}`);
    const workflow = sanitizeText(d.name, 100, "Workflow");
    const branch = sanitizeText(d.branch, 100, "main");
    const sha = sanitizeText(d.sha, 20, d.headSha.slice(0, 7));
    const actor = sanitizeText(d.actor, 64, "unknown");
    const envs = d.envs.map((e) => sanitizeText(e.name, 40)).filter(Boolean).join(", ") || "—";
    const supersededText = d.superseded.length ? `${d.superseded.length}${d.more ? "+" : ""} older` : "None";
    const properties: FieldValue[] = [
      { label: "Repository", value: repo, mono: true },
      { label: "Workflow", value: workflow },
      { label: "Environments", value: envs, tone: decision ? "neutral" : "bad" },
      { label: "Branch", value: branch, mono: true },
      { label: "Commit", value: sha, mono: true },
      { label: "Actor", value: actor },
      { label: "Superseded", value: supersededText, ...(d.superseded.length ? { tone: "warn" as const } : {}) },
      ...(decision
        ? [{ label: "Status", value: `${decision.state === "approved" ? "Approved" : "Rejected"} · updating`, tone: decision.state === "approved" ? "ok" as const : "bad" as const }]
        : []),
    ];
    return {
      id: String(d.id),
      title,
      note: `${repo} · ${envs} · ${sha}`,
      group: decision ? "Decided" : "Waiting for approval",
      detail: `${workflow} · ${branch} · by ${actor}`,
      detailNote: decision ? decision.state : envs,
      properties,
      ...(canApprove && !decision ? { actions: actionsFor(d, d.superseded.length) } : {}),
    };
  });

  const waitingRows: TableRow[] = deploys.map((d) => {
    const decision = decided.get(d.id);
    const repo = sanitizeText(d.repo, 120, "unknown");
    const title = sanitizeText(d.title, 120, `Run ${d.id}`);
    const envs = d.envs.map((e) => sanitizeText(e.name, 40)).filter(Boolean).join(", ") || "—";
    const sha = sanitizeText(d.sha, 20, d.headSha.slice(0, 7));
    const actor = sanitizeText(d.actor, 64, "unknown");
    return {
      id: String(d.id),
      command: `packs deploys show ${d.id}`,
      cells: { title, repo, envs: decision ? decision.state : envs, sha, actor },
      tones: { envs: decision ? (decision.state === "approved" ? "ok" : "bad") : "bad" },
      summary: `${title} · ${repo} · ${decision ? decision.state : envs} · ${sha}`,
    };
  });

  const logRows: TableRow[] = log.slice(0, 20).map((a) => ({
    id: `log-${a.id}`,
    cells: {
      kind: sanitizeText(a.kind, 64, "deploy"),
      target: sanitizeText(a.target, 120, "unknown"),
      outcome: a.ok ? "done" : "failed",
      detail: sanitizeText(a.error ?? a.detail ?? "", 200, "—"),
    },
    tones: { outcome: a.ok ? "ok" : "bad" },
  }));

  const errorNote = input.error ? sanitizeText(input.error, 160, "Deploys unavailable") : null;
  const emptyWaiting = errorNote
    ? `Could not load deploys: ${errorNote}`
    : input.stale
      ? "Nothing waiting (snapshot stale)."
      : "Nothing waiting for approval.";

  const summary = errorNote
    ? "Deploys unavailable"
    : waitingCount === 0
      ? "Nothing waiting"
      : `${waitingCount} waiting${staleCount ? ` · ${staleCount} superseded` : ""}${input.stale ? " · stale" : ""}`;

  return {
    id: "deploys",
    name: "Deploys",
    icon: "rocket",
    shortcut: input.shortcut ?? "d",
    about: "Runs waiting for your approval, approved or rejected from Dovre, and recent decisions.",
    summary,
    badge: { text: String(waitingCount), tone: waitingCount > 0 ? "bad" : "ok" },
    defaultClicks: {
      "deploy.approve": "twice",
      "deploy.reject": "twice",
      "deploy.reject-superseded": "twice",
    },
    entries,
    page: {
      blocks: [
        {
          kind: "metrics",
          title: "Deploy queue",
          items: [
            { label: "Waiting", value: String(waitingCount), tone: waitingCount > 0 ? "warn" : "ok" },
            { label: "Superseded", value: String(staleCount), tone: staleCount > 0 ? "bad" : "neutral" },
            { label: "Recent decisions", value: String(log.length) },
          ],
        },
        {
          kind: "table",
          title: "Waiting for approval",
          columns: [
            { key: "title", label: "Run", priority: "primary" },
            { key: "repo", label: "Repo", priority: "secondary" },
            { key: "envs", label: "Environments", priority: "primary" },
            { key: "sha", label: "Commit", priority: "secondary" },
            { key: "actor", label: "Actor", priority: "secondary" },
          ],
          rows: waitingRows,
          empty: emptyWaiting,
        },
        {
          kind: "table",
          title: "Decided here",
          columns: [
            { key: "kind", label: "Action", priority: "primary" },
            { key: "target", label: "Target", priority: "secondary" },
            { key: "outcome", label: "Outcome", priority: "primary" },
            { key: "detail", label: "Detail", priority: "secondary" },
          ],
          rows: logRows,
          empty: "No deploy decisions logged yet.",
        },
      ],
    },
  };
}
