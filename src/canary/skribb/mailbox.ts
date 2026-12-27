/** Reads Skribb's mailbox when one of its pages is opened, and again before anything is done from it. */
import type { ServiceEnvelope } from "../hosted.ts";
import type { OpenedView, PackViewLoader, View } from "../pack.ts";
import { BOXES, type Box, type Mailbox } from "./reports/postboks.ts";
import { applicationView, boxActions, boxBlocks, boxTabs, type Ctx, messageView, type RecordView, reportView, unreadBox } from "./views/index.ts";

export type ReadMailbox = (box: Box) => Promise<ServiceEnvelope<Mailbox>>;

const RECORD = /^packs skribb (message|report|application) ([a-zA-Z0-9_-]+)$/;

/** Which box a command opens. */
export function boxOf(command: string): Box | undefined {
  const name = command === "packs skribb tab mailbox" ? "inbox" : /^packs skribb mailbox ([a-z]+)$/.exec(command)?.[1];
  return BOXES.find((b) => b.id === name)?.id;
}

/** What a message, report or application shows before, or without, an answer. */
export function recordView(command: string, base: View): View | undefined {
  const what = RECORD.exec(command)?.[1];
  if (!what) return undefined;
  return {
    ...base, command, title: `Skribb ${what}`, summary: "", layout: "detail",
    sections: [{ title: "Mailbox", rows: [] }],
    blocks: [unreadBox("Open this in the hosted workspace to read it.")], actions: [],
  };
}

const WHERE = { message: ["inbox", "archive"], report: ["reports"], application: ["addresses"] } as const satisfies Record<string, readonly Box[]>;

const problemOf = (res: ServiceEnvelope<Mailbox>) => (res.state === "ok" ? undefined : res.state === "offline" ? res.reason : res.error);

function find(ctx: Ctx, what: keyof typeof WHERE, id: string, page: Mailbox): RecordView | { error: string } | undefined {
  if (what === "message") {
    if (page.mail && "error" in page.mail) return page.mail;
    const m = page.mail?.data.find((x) => x.id === id);
    return m && messageView(ctx, m, page);
  }
  if (what === "report") {
    if (page.reports && "error" in page.reports) return page.reports;
    const r = page.reports && [...page.reports.data.open, ...page.reports.data.closed].find((x) => x.id === id);
    return r ? reportView(ctx, r, page) : undefined;
  }
  if (page.handles && "error" in page.handles) return page.handles;
  const a = page.handles && [...page.handles.data.pending, ...page.handles.data.decided].find((x) => x.id === id);
  return a ? applicationView(ctx, a, page) : undefined;
}

export function mailboxLoader(ctx: Ctx, read: ReadMailbox): PackViewLoader {
  return async (command, base): Promise<OpenedView | undefined> => {
    // The base ends in the block that stands in for what's read here.
    const rest = (base.blocks ?? []).slice(0, -1);
    const without = (why: string): OpenedView => ({ view: { ...base, blocks: [...rest, unreadBox(why)] }, problem: why });
    const box = boxOf(command);
    const [, what, id] = RECORD.exec(command) ?? [];
    if (!box && !what) return undefined;
    try {
      if (box) {
        const res = await read(box);
        if (res.state !== "ok") return without(problemOf(res)!);
        return { view: { ...base, blocks: [...rest, ...boxBlocks(ctx, res.data, box)], actions: boxActions(res.data, box) } };
      }
      const kind = what as keyof typeof WHERE;
      const answers = await Promise.all(WHERE[kind].map((b) => read(b)));
      let problem: string | undefined;
      for (const [i, res] of answers.entries()) {
        const found = res.state === "ok" ? find(ctx, kind, id!, res.data) : { error: problemOf(res)! };
        if (res.state === "ok" && found && !("error" in found)) {
          return { view: { ...base, ...found, blocks: [...boxTabs(res.data, WHERE[kind][i]!), ...found.blocks] } };
        }
        if (found && "error" in found) problem ??= found.error;
      }
      return without(problem ?? `Skribb has no such ${kind}, or it's too old to be listed.`);
    } catch {
      return without("Skribb's answer had a shape this page doesn't know.");
    }
  };
}
