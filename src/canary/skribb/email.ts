/** Reads Skribb's email figures and its sample mails when one of their pages is opened. Kept nowhere. */
import type { ServiceEnvelope } from "../hosted.ts";
import type { OpenedView, PackViewLoader, View } from "../pack.ts";
import { type Email, EMAIL_WINDOWS, type EmailWindow, type SampleMail, type Samples } from "./reports/epost.ts";
import { type Ctx, emailBlocks, sampleView, SAMPLES, samplesView, unreadEmail } from "./views/index.ts";

export type ReadEmail = {
  email: (hours: number) => Promise<ServiceEnvelope<Email>>;
  samples: () => Promise<ServiceEnvelope<Samples>>;
  sample: (id: string, example?: string) => Promise<ServiceEnvelope<SampleMail>>;
};

const SAMPLE = /^packs skribb sample ([a-zA-Z0-9_-]+)(?: --example ([a-zA-Z0-9_-]+))?$/;

/** Which window a command opens; a day unless it says. */
export function windowOf(command: string): EmailWindow | undefined {
  const name = command === "packs skribb tab email" ? "day" : /^packs skribb email ([a-z]+)$/.exec(command)?.[1];
  return EMAIL_WINDOWS.find((w) => w.id === name)?.id;
}

/** What the sample mails show before, or without, an answer. */
export function sampleBase(command: string, base: View): View | undefined {
  if (command !== SAMPLES && !SAMPLE.test(command)) return undefined;
  return {
    ...base, command, title: command === SAMPLES ? "Every mail Skribb sends" : "Skribb mail", summary: "", layout: "detail",
    sections: [], blocks: [unreadEmail("Open this in the hosted workspace to read it.")], actions: [],
  };
}

const problemOf = (res: ServiceEnvelope<unknown>) => (res.state === "ok" ? undefined : res.state === "offline" ? res.reason : res.error);

export function emailLoader(ctx: Ctx, read: ReadEmail): PackViewLoader {
  return async (command, base): Promise<OpenedView | undefined> => {
    // The base ends in the block that stands in for what's read here.
    const rest = (base.blocks ?? []).slice(0, -1);
    const without = (why: string): OpenedView => ({ view: { ...base, blocks: [...rest, unreadEmail(why)] }, problem: why });
    const window = windowOf(command);
    const [, id, example] = SAMPLE.exec(command) ?? [];
    if (!window && !id && command !== SAMPLES) return undefined;
    try {
      if (window) {
        const res = await read.email(EMAIL_WINDOWS.find((w) => w.id === window)!.hours);
        return res.state === "ok" ? { view: { ...base, blocks: [...rest, ...emailBlocks(ctx, res.data, window)] } } : without(problemOf(res)!);
      }
      if (!id) {
        const res = await read.samples();
        return res.state === "ok" ? { view: { ...base, ...samplesView(res.data) } } : without(problemOf(res)!);
      }
      const [mail, list] = await Promise.all([read.sample(id, example), read.samples()]);
      if (mail.state !== "ok") return without(problemOf(mail)!);
      // Without the list the mail still shows, only without its name and other examples.
      return { view: { ...base, ...sampleView(mail.data, list.state === "ok" ? list.data.mails.find((m) => m.id === id) : undefined) } };
    } catch {
      return without("Skribb's answer had a shape this page doesn't know.");
    }
  };
}
