/**
 * 1C write-action handler for Skribb's high-stakes ops writes (#691).
 */
import type { CanaryActionHandler } from "../actions.ts";
import type { SkribbClient } from "./client.ts";
import { SKRIBB_WRITE_KINDS } from "./types.ts";

export function createSkribbActionHandler(client: SkribbClient, onMutate?: () => Promise<void>): CanaryActionHandler {
  return async (input) => {
    if (input.op !== SKRIBB_WRITE_KINDS.toggleAccount) {
      return { ok: false, message: `Unsupported Skribb action: ${input.op}` };
    }
    const id = /^packs skribb show acct-([a-zA-Z0-9-]+)$/.exec(input.command)?.[1];
    // Which way it goes is the button itself, checked against the live view, never a form field.
    const status = input.actionId === `pause-${id}` ? "paused" : input.actionId === `resume-${id}` ? "active" : undefined;
    if (!id || !status) return { ok: false, message: "Invalid account target." };
    const res = await client.setAccountStatus(id, status);
    if (res.state !== "ok") return { ok: false, message: res.state === "offline" ? res.reason : res.error };
    await onMutate?.();
    return { ok: true, message: res.data.message ?? (status === "paused" ? "Account paused." : "Account resumed.") };
  };
}
