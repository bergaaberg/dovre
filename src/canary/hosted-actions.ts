/**
 * Unified 1C write-action dispatcher for the hosted canary Worker (#695, #704, #708).
 * Routes `tasks.*` (without local Rex control), `deploys.*`, `db.query`, `logs.search`, `system.refresh`,
 * and whatever the instance's own packs do.
 */
import type { D1 } from "../db.ts";
import type { Deploy, Ghe } from "../sources/ghe.ts";
import type { ActionHandler } from "./actions.ts";
import { decideHostedDeploy, executeDeployAction, rejectHostedSuperseded, type DeployActionOp } from "./deploys.ts";
import { executeTaskAction, type TaskActionDeps, type TasksStore } from "./tasks.ts";

export type HostedActionDeps = {
  owners: string;
  tasks?: TasksStore;
  /** Starting agents on tasks, where there's a Rex to start them in. */
  agents?: Pick<TaskActionDeps, "launchRex" | "harnesses" | "taskTools">;
  /** The instance's pack that does an op, when one does (`instance.ts`). */
  instance?: (op: string) => ActionHandler | undefined;
  /** Mute, unmute and resolve on Signals. */
  signals?: ActionHandler;
  /** The read-only SQL runner (`db.query`). */
  database?: ActionHandler;
  /** The search box on Logs (`logs.search`), which only opens a page. */
  logs?: ActionHandler;
  deploys?: {
    ghe: Ghe;
    db: D1;
    list: () => readonly Deploy[];
  };
  onMutate?: () => Promise<void>;
  now?: () => number;
};

const DEPLOY_OPS = new Set<string>(["deploys.approve", "deploys.reject", "deploys.reject_superseded"]);

export function createHostedActionHandler(deps: HostedActionDeps): ActionHandler {
  return async (input, descriptor, view) => {
    if (input.op.startsWith("tasks.")) {
      if (!deps.tasks) return { ok: false, message: "Tasks storage is not configured." };
      const res = await executeTaskAction(input, {
        store: deps.tasks,
        viewer: input.viewer ?? "",
        owners: deps.owners,
        now: deps.now,
        ...deps.agents,
      });
      if (res.ok) await deps.onMutate?.();
      return res;
    }

    if (DEPLOY_OPS.has(input.op)) {
      if (!deps.deploys) return { ok: false, message: "Deploy approvals require GitHub and D1 bindings." };
      const m = /^packs deploys show (\d+)$/.exec(input.command.trim());
      if (!m) return { ok: false, message: "Invalid deploy target." };
      const runId = Number(m[1]);
      const list = deps.deploys.list();
      const deploy = list.find((d) => d.id === runId);
      if (!deploy) return { ok: false, message: `Deploy run ${runId} is no longer waiting.` };
      const res = await executeDeployAction(
        {
          op: input.op as DeployActionOp,
          repo: deploy.repo,
          runId: deploy.id,
          workflow: deploy.name,
          version: input.version,
        },
        {
          ghe: deps.deploys.ghe,
          db: deps.deploys.db,
          owners: deps.owners,
          approve: true,
          currentDeploys: deps.deploys.list,
          decide: decideHostedDeploy,
          rejectSuperseded: rejectHostedSuperseded,
        },
      );
      if (res.ok) await deps.onMutate?.();
      return { ok: res.ok, message: res.message };
    }

    if (input.op === "system.refresh") {
      await deps.onMutate?.();
      return { ok: true, message: "Refreshed all sources." };
    }

    if (input.op === "db.query" || input.op === "db.filter") {
      if (!deps.database) return { ok: false, message: "The database plugin is not enabled." };
      return deps.database(input, descriptor, view);
    }

    if (input.op === "logs.search") {
      if (!deps.logs) return { ok: false, message: "Logs aren't connected." };
      return deps.logs(input, descriptor, view);
    }

    const act = input.op.startsWith("signals.") ? deps.signals : deps.instance?.(input.op);
    if (act) {
      const res = await act(input, descriptor, view);
      if (res.ok) await deps.onMutate?.();
      return res;
    }

    return { ok: false, message: `Unsupported action: ${input.op}` };
  };
}
