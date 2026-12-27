/**
 * 1C write-action handler for Skribb's high-stakes ops writes (#691). What a write acts on is the
 * descriptor's `target`, built from the customer as just read and never from a form field.
 */
import type { CanaryActionHandler } from "../actions.ts";
import type { SkribbClient } from "./client.ts";
import { SKRIBB_WRITE_KINDS } from "./types.ts";

export function createSkribbActionHandler(client: SkribbClient, onMutate?: () => Promise<void>): CanaryActionHandler {
  const send = (op: string, target: Readonly<Record<string, string>>) => {
    const { id, status, type, plan, address } = target;
    if (op === SKRIBB_WRITE_KINDS.toggleAccount && id && (status === "paused" || status === "active")) return client.setAccountStatus(id, status);
    if (op === SKRIBB_WRITE_KINDS.restoreAccount && id && (type === "writer" || type === "reader")) return client.restoreAccount(id, type);
    if (op === SKRIBB_WRITE_KINDS.setPlan && id && plan !== undefined) return client.setPlan(id, plan);
    if (op === SKRIBB_WRITE_KINDS.unblockEmail && address) return client.unblockEmail(address);
    return undefined;
  };
  return async (input, descriptor) => {
    const sent = send(input.op, descriptor.target ?? {});
    if (!sent) return { ok: false, message: `Unsupported Skribb action: ${input.op}` };
    const res = await sent;
    if (res.state !== "ok") return { ok: false, message: res.state === "offline" ? res.reason : res.error };
    await onMutate?.();
    return { ok: true, message: res.data.message ?? "Done." };
  };
}
