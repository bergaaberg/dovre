/** The Skribb tabs: one builder each, under the same row of tabs and the same word on what failed. */
import { type Block, BLOCK_LIMITS, type TabsBlock } from "../../blocks.ts";
import { clock } from "../format.ts";
import { dataOf } from "../reports/area.ts";
import { REPORTS } from "../reports.ts";
import { SKRIBB_TABS, type SkribbTab } from "../types.ts";
import { type AccountPick, accountsBlocks } from "./accounts.ts";
import { domainNeeds, domainsBlocks } from "./domains.ts";
import { unreadEmail } from "./email.ts";
import { growthBlocks } from "./growth.ts";
import { checksNeeding, healthBlocks } from "./health.ts";
import { type Ctx, failures, safely, tabCommand, table, unreadPage } from "./kit.ts";
import { unreadBox } from "./mailbox.ts";
import { overviewBlocks } from "./overview.ts";
import { revenueBlocks } from "./revenue.ts";
import { unreadStatus } from "./status.ts";

export { accountEntry, type AccountPick, pickedCommands } from "./accounts.ts";
export { field, recordActions, recordBlocks, recordFields, standing, unread } from "./customer.ts";
export { emailBlocks, SAMPLES, samplesView, sampleView, unreadEmail } from "./email.ts";
export { applicationView, boxActions, boxBlocks, boxTabs, messageView, reportView, type RecordView, unreadBox } from "./mailbox.ts";
export { ANNOUNCE, announceView, incidentView, STATUS_TAB, statusBlocks, unreadStatus } from "./status.ts";
export { aiBlocks, briefsBlocks, briefView } from "./ai.ts";
export { liveBlocks, liveCommand, type LivePick } from "./live.ts";
export { pathOfToken, visibilityBlocks, visibilityCommand } from "./visibility.ts";
export { unreadPage } from "./kit.ts";
export type { Ctx } from "./kit.ts";

/** What each tab's count is, when it could be read. */
function counts({ snap, accounts }: Ctx): Partial<Record<SkribbTab, { count: number; tone?: "warn" }>> {
  const h = snap.reports.helse.data;
  const d = snap.reports.domener.data;
  // Skribb lists unread mail among what needs someone, and leaves it out when there is none.
  const needs = dataOf(snap.reports.oversikt.data?.attention);
  const unread = needs?.find((n) => n.kind === "unread-inbox");
  const needing = (count: number) => ({ count, ...(count > 0 ? { tone: "warn" as const } : {}) });
  return {
    ...(h ? { health: needing(h.standing + h.jobsNeeding + checksNeeding(h.integrity)) } : {}),
    ...(accounts ? { accounts: { count: accounts.filter((a) => a.type !== "house" && a.status !== "deleted").length } } : {}),
    ...(needs ? { mailbox: needing(unread && "count" in unread ? unread.count : 0) } : {}),
    ...(d ? { domains: needing(domainNeeds(d).length) } : {}),
  };
}

function tabs(ctx: Ctx, active: SkribbTab): TabsBlock {
  let by: ReturnType<typeof counts> = {};
  try {
    by = counts(ctx);
  } catch {
    // An odd-shaped report says so on its own tab.
  }
  return { kind: "tabs", title: "Skribb", items: SKRIBB_TABS.map((t) => ({ label: t.label, command: tabCommand(t.id), active: active === t.id, ...by[t.id] })) };
}

/** On Overview, which reports failed and what stands in for them. The other tabs say it in place. */
const failed = (ctx: Ctx): Block[] =>
  safely("Couldn't be read", () => {
    const list = failures(ctx.snap);
    return list.length === 0 ? [] : [
      table("Couldn't be read", ["Report", "Why", "Showing"], list.map((f) => ({
        id: f.name,
        cells: [{ text: REPORTS[f.name].label, tone: f.at ? "warn" : "bad" }, f.error, f.at ? `The answer from ${clock(f.at)}` : "Nothing"],
      }))),
    ];
  });

export function tabBlocks(ctx: Ctx, tab: SkribbTab, pick?: AccountPick): Block[] {
  const later = (title: string) => () => [unreadPage(title, "Open this in the hosted workspace to read it.")];
  const body: Record<SkribbTab, () => Block[]> = {
    overview: () => [...failed(ctx), ...overviewBlocks(ctx)],
    live: later("Live"),
    visibility: later("Visibility"),
    ai: later("AI"),
    health: () => healthBlocks(ctx),
    // Read when it's opened, in this block's place, like the mailbox.
    status: () => [unreadStatus("Open this in the hosted workspace to read it.")],
    accounts: () => accountsBlocks(ctx, pick),
    revenue: () => revenueBlocks(ctx),
    growth: () => growthBlocks(ctx),
    domains: () => domainsBlocks(ctx),
    email: () => [unreadEmail("Open this in the hosted workspace to read it.")],
    mailbox: () => [unreadBox("Open this in the hosted workspace to read it.")],
  };
  return [tabs(ctx, tab), ...body[tab]()].slice(0, BLOCK_LIMITS.maxBlocks);
}
