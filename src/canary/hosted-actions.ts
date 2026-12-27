/**
 * Unified 1C write-action dispatcher for the hosted canary Worker (#695).
 * Routes `tasks.*` (without local Rex control) and `skribb.*` actions.
 */
import type { CanaryActionHandler } from "./actions.ts";
import { createSkribbActionHandler, type SkribbClient } from "./skribb.ts";
import { executeTaskAction, type TasksStore } from "./tasks.ts";

export type HostedActionDeps = {
  owners: string;
  tasks?: TasksStore;
  skribb?: SkribbClient;
  onMutate?: () => Promise<void>;
  now?: () => number;
};

export function createHostedActionHandler(deps: HostedActionDeps): CanaryActionHandler {
  const skribbHandler = deps.skribb ? createSkribbActionHandler(deps.skribb, deps.onMutate) : undefined;

  return async (input, descriptor, view) => {
    if (input.op.startsWith("tasks.")) {
      if (!deps.tasks) return { ok: false, message: "Tasks storage is not configured." };
      const res = await executeTaskAction(input, {
        store: deps.tasks,
        viewer: input.viewer ?? "",
        owners: deps.owners,
        now: deps.now,
      });
      if (res.ok) await deps.onMutate?.();
      return res;
    }

    if (input.op === "system.refresh") {
      await deps.onMutate?.();
      return { ok: true, message: "Refreshed all sources." };
    }

    if (input.op.startsWith("skribb.")) {
      if (!skribbHandler) return { ok: false, message: "Skribb service binding is not configured." };
      return skribbHandler(input, descriptor, view);
    }

    return { ok: false, message: `Unsupported action: ${input.op}` };
  };
}
