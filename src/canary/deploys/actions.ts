/**
 * Verified deploy action runner for the canary pilot (#662).
 * Callers inject `decide` and `rejectSuperseded` (e.g., from `src/packs/core/deploys/act.ts`
 * at the entrypoint) so zero logic is duplicated and `src/` pack isolation stays intact.
 */
import { repoIn, runId } from "../../actions/deploys.ts";
import type { D1 } from "../../db.ts";
import type { Deploy, Ghe } from "../../sources/ghe.ts";

export type DeployActionOp = "deploys.approve" | "deploys.reject" | "deploys.reject_superseded";

export type DeployActionRequest = {
  op: DeployActionOp;
  repo: string;
  runId: number;
  workflow?: string;
  version: string;
};

export type DeployActionResult = {
  ok: boolean;
  reason?:
    | "approval_disabled"
    | "unauthorized_repo"
    | "invalid_run"
    | "not_found"
    | "stale_version"
    | "invalid_workflow"
    | "forge_rejected";
  message: string;
  ids?: number[];
};

export type DecideFn = (
  ghe: Ghe,
  db: D1,
  repo: string,
  run: number,
  state: "approved" | "rejected",
) => Promise<{ ok: boolean; message: string }>;

export type RejectSupersededFn = (
  ghe: Ghe,
  db: D1,
  repo: string,
  workflow: string,
) => Promise<{ ok: boolean; message: string; ids: number[] }>;

export async function executeDeployAction(
  req: DeployActionRequest,
  deps: {
    ghe: Ghe;
    db: D1;
    owners: string;
    approve: boolean;
    currentDeploys: () => readonly Deploy[];
    decide: DecideFn;
    rejectSuperseded: RejectSupersededFn;
    onDecided?: (ids: number[], state: "approved" | "rejected") => void;
  },
): Promise<DeployActionResult> {
  if (!deps.approve) {
    return { ok: false, reason: "approval_disabled", message: "Deploy approvals are disabled." };
  }
  const repo = repoIn(deps.owners, req.repo);
  if (!repo) {
    return { ok: false, reason: "unauthorized_repo", message: "Repository is outside REPO_OWNERS." };
  }
  const id = runId(String(req.runId));
  if (!id) {
    return { ok: false, reason: "invalid_run", message: "Invalid workflow run ID." };
  }
  const deploy = deps.currentDeploys().find((d) => d.repo.toLowerCase() === repo && d.id === id);
  if (!deploy) {
    return { ok: false, reason: "not_found", message: "Deploy run is no longer waiting." };
  }
  if (deploy.headSha !== req.version) {
    return { ok: false, reason: "stale_version", message: "Deploy revision changed; reload before deciding." };
  }

  if (req.op === "deploys.reject_superseded") {
    const workflow = req.workflow ?? deploy.name;
    if (!workflow || workflow.length >= 200) {
      return { ok: false, reason: "invalid_workflow", message: "Invalid workflow name." };
    }
    const res = await deps.rejectSuperseded(deps.ghe, deps.db, repo, workflow);
    if (res.ids.length > 0) deps.onDecided?.(res.ids, "rejected");
    return res.ok
      ? { ok: true, message: res.message, ids: res.ids }
      : { ok: false, reason: "forge_rejected", message: res.message, ids: res.ids };
  }

  const state = req.op === "deploys.approve" ? "approved" : "rejected";
  const res = await deps.decide(deps.ghe, deps.db, repo, id, state);
  if (res.ok) deps.onDecided?.([id], state);
  return res.ok
    ? { ok: true, message: res.message, ids: [id] }
    : { ok: false, reason: "forge_rejected", message: res.message };
}
