/**
 * 1C write-action handler for Skribb's high-stakes ops writes (#691).
 */
import type { CanaryActionHandler } from "../actions.ts";
import type { SkribbClient } from "./client.ts";
import { SKRIBB_WRITE_KINDS } from "./types.ts";

function recordIdFromCommand(command: string, prefix: "startup-" | "acct-"): string | null {
  const m = new RegExp(`^packs skribb show ${prefix}([a-zA-Z0-9-]+)$`).exec(command);
  return m ? m[1] : null;
}

export function createSkribbActionHandler(
  client: SkribbClient,
  onMutate?: () => Promise<void>,
): CanaryActionHandler {
  return async (input) => {
    if (input.op === SKRIBB_WRITE_KINDS.retryStartup) {
      const id = recordIdFromCommand(input.command, "startup-");
      if (!id) return { ok: false, message: "Invalid startup target." };
      const res = await client.retryStartup(id);
      if (res.state !== "ok") {
        return { ok: false, message: res.state === "offline" ? res.reason : res.error };
      }
      await onMutate?.();
      return { ok: true, message: res.data.message ?? `Retried startup ${id}.` };
    }

    if (input.op === SKRIBB_WRITE_KINDS.toggleAccount) {
      const id = recordIdFromCommand(input.command, "acct-");
      if (!id) return { ok: false, message: "Invalid account target." };
      const nextStatus = input.fields.status === "paused" ? "paused" : "active";
      const res = await client.toggleAccount(id, nextStatus, input.fields.reason || undefined);
      if (res.state !== "ok") {
        return { ok: false, message: res.state === "offline" ? res.reason : res.error };
      }
      await onMutate?.();
      return { ok: true, message: res.data.message ?? `Account ${id} set to ${nextStatus}.` };
    }

    if (input.op === SKRIBB_WRITE_KINDS.resendInvite) {
      const id = recordIdFromCommand(input.command, "acct-");
      if (!id) return { ok: false, message: "Invalid account target." };
      const res = await client.resendInvite(id);
      if (res.state !== "ok") {
        return { ok: false, message: res.state === "offline" ? res.reason : res.error };
      }
      await onMutate?.();
      return { ok: true, message: res.data.message ?? `Resent invite for account ${id}.` };
    }

    return { ok: false, message: `Unsupported Skribb action: ${input.op}` };
  };
}
