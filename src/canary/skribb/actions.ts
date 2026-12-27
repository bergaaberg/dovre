/**
 * 1C write-action handler for Skribb's high-stakes ops writes (#691). What a write acts on is the
 * descriptor's `target`, built from the record as just read and never from a form field.
 * Only what the operator writes, a reply or a reason, comes from the form.
 */
import type { CanaryActionHandler } from "../actions.ts";
import type { SkribbClient } from "./client.ts";
import { SKRIBB_WRITE_KINDS } from "./types.ts";

export function createSkribbActionHandler(client: SkribbClient, onMutate?: () => Promise<void>): CanaryActionHandler {
  const send = (op: string, target: Readonly<Record<string, string>>, fields: Readonly<Record<string, string>>) => {
    const { id, status, type, plan, address, archived } = target;
    const kinds = SKRIBB_WRITE_KINDS;
    if (op === kinds.toggleAccount && id && (status === "paused" || status === "active")) return client.setAccountStatus(id, status);
    if (op === kinds.restoreAccount && id && (type === "writer" || type === "reader")) return client.restoreAccount(id, type);
    if (op === kinds.setPlan && id && plan !== undefined) return client.setPlan(id, plan);
    if (op === kinds.unblockEmail && address) return client.unblockEmail(address);
    if (op === kinds.markRead) return id ? client.markRead(id) : client.markAllRead();
    if (op === kinds.archiveMail && id && archived) return client.archive(id, archived === "yes");
    if (op === kinds.replyMail && id && fields.text) return client.reply(id, fields.text);
    if (op === kinds.moveReport && id && status) return client.moveReport(id, status);
    if (op === kinds.grantAddress && id) return client.grantAddress(id);
    if (op === kinds.declineAddress && id && fields.reason) return client.declineAddress(id, fields.reason);
    return undefined;
  };
  return async (input, descriptor) => {
    const sent = send(input.op, descriptor.target ?? {}, input.fields);
    if (!sent) return { ok: false, message: `Unsupported Skribb action: ${input.op}` };
    const res = await sent;
    if (res.state !== "ok") return { ok: false, message: res.state === "offline" ? res.reason : res.error };
    await onMutate?.();
    return { ok: true, message: res.data.message ?? "Done." };
  };
}
