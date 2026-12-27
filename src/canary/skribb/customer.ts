/**
 * Reads one customer when their page is opened: an account's own page, or `packs skribb customer`
 * for anyone else at Skribb. Asked every time and kept nowhere.
 */
import type { Block } from "../blocks.ts";
import type { ServiceEnvelope } from "../hosted.ts";
import type { OpenedView, PackViewLoader, View } from "../pack.ts";
import { statusOf } from "./accounts.ts";
import type { Card, Customer } from "./reports/kunde.ts";
import { sanitizeOpsText } from "./types.ts";
import { accountEntry, type Ctx, field, recordActions, recordBlocks, recordFields, standing, unread } from "./views/index.ts";

export type ReadCustomer = (query: string) => Promise<ServiceEnvelope<Customer>>;

const LOOKUP = /^packs skribb customer (\S+)$/;
const ACCOUNT = /^packs skribb show acct-(\S+)$/;

/** What a lookup shows before, or without, an answer. */
export function lookupView(command: string, base: View): View | undefined {
  const who = LOOKUP.exec(command)?.[1];
  if (!who) return undefined;
  return { ...base, command, title: "Skribb customer", summary: sanitizeOpsText(who, 120), sections: [], blocks: [unread("Open this in the hosted workspace to look them up.")], actions: [] };
}

const nobody = (card: Card): Block => ({
  kind: "properties",
  title: "Nobody found",
  fields: [field("Looked up", card.query), field("Tip", "The lookup matches exactly. Check the spelling, or try the email address instead of the handle.")],
});

export function customerLoader(ctx: Ctx, read: ReadCustomer): PackViewLoader {
  const account = (id: string | undefined) => ctx.accounts?.find((a) => a.id === id);

  const own = (id: string, customer: Customer, base: View): View | undefined => {
    const a = account(id);
    const w = customer.card.writer;
    if (!a || !w || w.id !== id) return undefined;
    const entry = accountEntry(ctx, { ...a, status: statusOf(w), purgeAfter: w.purgeAfter }, customer);
    if (!entry) return undefined;
    return {
      ...base,
      command: `packs skribb show ${entry.id}`,
      title: entry.title,
      summary: entry.note,
      layout: "detail",
      blocks: [{ kind: "properties", title: entry.group, fields: entry.properties ?? [] }, ...(entry.blocks ?? [])],
      actions: entry.actions ?? [],
    };
  };

  /** Readers, blocked addresses, and writers too new for the snapshot. */
  const other = (command: string, base: View, customer: Customer): View => {
    const { card } = customer;
    const w = card.writer;
    if (card.empty) return { ...base, blocks: [nobody(card)], actions: [] };
    return {
      ...base,
      command,
      title: sanitizeOpsText(w?.displayName || card.reader?.name || card.email || card.query, 80),
      blocks: [
        { kind: "properties", title: "Customer", fields: [field("Email", card.email ?? "Unknown"), ...(w ? [field("Handle", `@${w.handle}`)] : []), standing(card), ...recordFields(customer, ctx.now)] },
        ...recordBlocks(customer, ctx.now),
      ],
      actions: recordActions(customer),
    };
  };

  return async (command, base): Promise<OpenedView | undefined> => {
    const id = ACCOUNT.exec(command)?.[1];
    const query = id ? account(id)?.email : LOOKUP.exec(command)?.[1];
    if (!query) return undefined;
    const without = (why: string): OpenedView => {
      const note = unread(why);
      return { view: { ...base, blocks: id ? [...(base.blocks ?? []).slice(0, 1), note, ...(base.blocks ?? []).slice(1)] : [note] }, problem: why };
    };
    const res = await read(query);
    if (res.state === "offline") return without(res.reason);
    if (res.state !== "ok") return without(res.error);
    try {
      const found = res.data.card.writer?.id;
      const view = id ? own(id, res.data, base) : (found && own(found, res.data, base)) || other(command, base, res.data);
      return view ? { view } : without("Skribb answered for somebody else.");
    } catch {
      return without("Skribb's answer had a shape this page doesn't know.");
    }
  };
}
