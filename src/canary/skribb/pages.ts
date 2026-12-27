/** Reads Live, Visibility, AI and the image briefs when one of them is opened, and again before a brief is moved. */
import type { ServiceEnvelope } from "../hosted.ts";
import type { OpenedView, PackViewLoader, View } from "../pack.ts";
import { type Ai, BRIEF_LISTS, type BriefList, type Briefs } from "./reports/ki.ts";
import type { Live, LiveQuery } from "./reports/puls.ts";
import { type Visibility, VISIBILITY_DAYS, type VisibilityQuery } from "./reports/synlighet.ts";
import type { SkribbTab } from "./types.ts";
import { aiBlocks, briefsBlocks, briefView, type Ctx, liveBlocks, type LivePick, pathOfToken, unreadPage, visibilityBlocks } from "./views/index.ts";

export type ReadPages = {
  live: (q: LiveQuery) => Promise<ServiceEnvelope<Live>>;
  visibility: (q: VisibilityQuery) => Promise<ServiceEnvelope<Visibility>>;
  ai: () => Promise<ServiceEnvelope<Ai>>;
  briefs: (list: BriefList) => Promise<ServiceEnvelope<Briefs>>;
};

/** How often an open Live page looks again, in seconds. */
const LIVE_EVERY = 15;

type Opened = { page: "live"; pick: LivePick } | { page: "visibility"; q: VisibilityQuery } | { page: "ai" } | { page: "briefs"; list: BriefList } | { page: "brief"; id: string };

export function pageOf(command: string): Opened | undefined {
  const [, name = "", rest = ""] = /^packs skribb (?:tab (?=live$|visibility$|ai$))?(live|visibility|ai|briefs|brief)((?: \S+)*)$/.exec(command) ?? [];
  if (name === "live") {
    const m = /^(?: --window (1h|3h))?(?: --show (moments|everything))?(?: --visits (outside|all))?$/.exec(rest);
    return m ? { page: "live", pick: { window: m[1] === "3h" ? "3h" : "1h", everything: m[2] === "everything", own: m[3] === "all" } } : undefined;
  }
  if (name === "visibility") {
    const m = /^(?: --days (\d+))?(?: --page (\S+))?$/.exec(rest);
    const days = m && VISIBILITY_DAYS.find((d) => d === (m[1] ?? "90"));
    const path = m?.[2] === undefined ? undefined : pathOfToken(m[2]);
    return days && (m[2] === undefined || path) ? { page: "visibility", q: { days, ...(path ? { page: path } : {}) } } : undefined;
  }
  if (name === "ai") return command === "packs skribb tab ai" ? { page: "ai" } : undefined;
  if (name === "briefs") {
    const list = BRIEF_LISTS.find((l) => ` ${l.id}` === rest)?.id;
    return list && { page: "briefs", list };
  }
  const id = name === "brief" ? /^ ([a-zA-Z0-9_-]+)$/.exec(rest)?.[1] : undefined;
  return id ? { page: "brief", id } : undefined;
}

/** Which tab a command opens; a brief is a page of its own. */
export function pageTab(command: string): SkribbTab | undefined {
  const page = pageOf(command)?.page;
  return page === "briefs" ? "ai" : page === "brief" ? undefined : page;
}

export function briefBase(command: string, base: View): View | undefined {
  if (pageOf(command)?.page !== "brief") return undefined;
  return { ...base, command, title: "Skribb image brief", summary: "", layout: "detail", sections: [], blocks: [unreadPage("brief", "Open this in the hosted workspace to read it.")], actions: [] };
}

const NAME = { live: "Live", visibility: "Visibility", ai: "AI", briefs: "Image briefs", brief: "Image brief" };
const problemOf = (res: ServiceEnvelope<unknown>) => (res.state === "ok" ? undefined : res.state === "offline" ? res.reason : res.error);

export function pagesLoader(ctx: Ctx, read: ReadPages): PackViewLoader {
  /** The first list that has it; Skribb caps each, so an old one may only be in its own. */
  const brief = async (id: string): Promise<Partial<View> | string> => {
    let problem: string | undefined;
    for (const lists of [["all"], ["pending", "attached", "skipped"]] as const) {
      for (const res of await Promise.all(lists.map((l) => read.briefs(l)))) {
        const items = res.state === "ok" ? res.data.items : { error: problemOf(res)! };
        if ("error" in items) problem ??= items.error;
        else {
          const found = items.data.find((b) => b.id === id);
          if (found) return briefView(ctx, found);
        }
      }
      if (problem) return problem;
    }
    return "Skribb has no such brief, or it's too old to be listed.";
  };

  const load = async (to: Opened): Promise<Partial<View> | string> => {
    switch (to.page) {
      case "live": {
        const res = await read.live({ minutes: to.pick.window === "3h" ? 180 : 60, include: to.pick.own ? "all" : "external" });
        return res.state === "ok" ? { blocks: liveBlocks(res.data, to.pick) } : problemOf(res)!;
      }
      case "visibility": {
        const res = await read.visibility(to.q);
        return res.state === "ok" ? { blocks: visibilityBlocks(res.data, to.q) } : problemOf(res)!;
      }
      case "ai": {
        const res = await read.ai();
        return res.state === "ok" ? { blocks: aiBlocks(ctx, res.data) } : problemOf(res)!;
      }
      case "briefs": {
        const res = await read.briefs(to.list);
        return res.state === "ok" ? { blocks: briefsBlocks(ctx, res.data, to.list) } : problemOf(res)!;
      }
      case "brief":
        return brief(to.id);
    }
  };

  return async (command, base): Promise<OpenedView | undefined> => {
    const to = pageOf(command);
    if (!to) return undefined;
    // The base ends in the block that stands in for what's read here.
    const rest = (base.blocks ?? []).slice(0, -1);
    const again = to.page === "live" ? { refreshEvery: LIVE_EVERY } : {};
    let found: Partial<View> | string;
    try {
      found = await load(to);
    } catch {
      found = "Skribb's answer had a shape this page doesn't know.";
    }
    if (typeof found === "string") return { view: { ...base, ...again, blocks: [...rest, unreadPage(NAME[to.page], found)] }, problem: found };
    return { view: { ...base, ...again, ...found, blocks: [...rest, ...(found.blocks ?? [])] } };
  };
}
