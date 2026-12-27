/** Reads Skribb's public status page when it, or an incident on it, is opened, and again before anything is published. */
import type { ServiceEnvelope } from "../hosted.ts";
import type { OpenedView, PackViewLoader, View } from "../pack.ts";
import type { StatusPage } from "./reports/status.ts";
import { ANNOUNCE, announceView, type Ctx, incidentView, STATUS_TAB, statusBlocks, unreadStatus } from "./views/index.ts";

export type ReadStatus = () => Promise<ServiceEnvelope<StatusPage>>;

const INCIDENT = /^packs skribb incident ([a-zA-Z0-9_-]+)$/;

/** What an incident, or the page for a new one, shows before or without an answer. */
export function incidentBase(command: string, base: View): View | undefined {
  const announce = command === ANNOUNCE;
  if (!announce && !INCIDENT.test(command)) return undefined;
  return {
    ...base, command, title: announce ? "New incident" : "Skribb incident", summary: "", layout: "detail",
    sections: [{ title: "Status", rows: [] }],
    blocks: [unreadStatus("Open this in the hosted workspace to read it.")], actions: [],
  };
}

export function statusLoader(ctx: Ctx, read: ReadStatus): PackViewLoader {
  return async (command, base): Promise<OpenedView | undefined> => {
    const id = INCIDENT.exec(command)?.[1];
    if (command !== STATUS_TAB && command !== ANNOUNCE && !id) return undefined;
    // The base ends in the block that stands in for what's read here.
    const rest = (base.blocks ?? []).slice(0, -1);
    const without = (why: string): OpenedView => ({ view: { ...base, blocks: [...rest, unreadStatus(why)] }, problem: why });
    try {
      const res = await read();
      if (res.state !== "ok") return without(res.state === "offline" ? res.reason : res.error);
      const page = res.data;
      if (command === STATUS_TAB) return { view: { ...base, blocks: [...rest, ...statusBlocks(ctx, page)] } };
      if (page.incidents === null) return without("Skribb has nowhere to keep incidents: skribb-web lacks its STATUS_INCIDENTS binding.");
      if ("error" in page.incidents) return without(page.incidents.error);
      if (command === ANNOUNCE) return { view: { ...base, ...announceView(ctx, page, page.incidents.data) } };
      const found = page.incidents.data.find((i) => i.id === id);
      return found ? { view: { ...base, ...incidentView(ctx, found, page) } } : without("There's no such incident any more.");
    } catch {
      return without("Skribb's answer had a shape this page doesn't know.");
    }
  };
}
