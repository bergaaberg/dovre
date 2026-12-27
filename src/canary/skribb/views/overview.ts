/** Overview: what needs someone, the headline numbers, what the accounts are, and the day's traffic. */
import type { Block, MetricItem } from "../../blocks.ts";
import { isActive, isNew, tellsProducts, typeLabel } from "../accounts.ts";
import { count, kroner, plural, share, signedCount, signedKroner } from "../format.ts";
import { dataOf } from "../reports/area.ts";
import type { AttentionItem } from "../reports/oversikt.ts";
import { ACCOUNT_TYPES, type SkribbTab } from "../types.ts";
import { area, type Cell, type Ctx, metrics, report, safely, tabCommand, table } from "./kit.ts";
import { requestChart } from "./traffic.ts";

const WHERE: Record<AttentionItem["kind"], SkribbTab> = {
  "error-rate": "health",
  "failing-job": "health",
  "webhook-backlog": "health",
  "quota-blocked": "health",
  "disabled-endpoints": "health",
  "api-stuck": "health",
  "standing-job": "health",
  "unread-inbox": "overview",
  "unhandled-errors": "health",
  domain: "domains",
};

function attentionLine(item: AttentionItem): string {
  switch (item.kind) {
    case "error-rate":
      return `The error rate is ${share(item.rate, 1)} over the last day`;
    case "failing-job":
      return `The job ${item.job} has ${plural(item.errorCount, "error")}`;
    case "webhook-backlog":
      return `${plural(item.count, "webhook")} waiting`;
    case "quota-blocked":
      return `${plural(item.count, "publication")} blocked on email quota`;
    case "disabled-endpoints":
      return `${plural(item.count, "webhook endpoint")} switched off`;
    case "api-stuck":
      return `${plural(item.count, "API write")} stuck`;
    case "standing-job":
      return `${item.job}: ${item.means} (${count(item.value)}, ${count(item.standingHours)} h)`;
    case "unread-inbox":
      return `${plural(item.count, "unread message")} in Skribb's mailbox`;
    case "unhandled-errors":
      return `${plural(item.count, "error")} standing unhandled`;
    case "domain":
      return item.line;
    default:
      return "Something Skribb flagged that this page doesn't know how to say yet";
  }
}

const label = (tab: SkribbTab) => (tab === "overview" ? "Skribb's mailbox" : tab[0]!.toUpperCase() + tab.slice(1));

function headline({ snap }: Ctx): Block[] {
  const o = snap.reports.oversikt.data;
  const growth = dataOf(o?.growth);
  const mrr = dataOf(o?.mrrOre) ?? dataOf(snap.reports.inntekt.data?.mrr)?.totalMrrOre;
  const ledger = dataOf(snap.reports.inntekt.data?.ledger);
  const payers = dataOf(snap.reports.inntekt.data?.accounts);
  const fleet = dataOf(snap.reports.helse.data?.fleet)?.totals;
  const out = (name: string, tab: SkribbTab, known: boolean, value: () => string, note: () => string | undefined): MetricItem => {
    const text = known ? note() : "Couldn't be read";
    return { label: name, value: known ? value() : "—", ...(text ? { note: text } : {}), command: tabCommand(tab) };
  };
  return [
    metrics("Right now", [
      out("MRR", "revenue", mrr !== undefined, () => kroner(mrr!), () => (ledger ? `${signedKroner(ledger.window.netOre)} in 30 days` : "Billed subscriptions")),
      out("Paying accounts", "revenue", !!payers, () => count(payers!.length), () => undefined),
      out("New creators, 7 days", "growth", !!growth, () => count(growth!.newThisWeek), () => `${signedCount(growth!.newThisWeek - growth!.newWeekBefore)} on the week before`),
      out("Published, 28 days", "growth", !!growth, () => share(growth!.recentLive, growth!.recentSignups), () => `${count(growth!.recentLive)} of ${plural(growth!.recentSignups, "signup")}`),
      out("Active creators, 7 days", "growth", !!growth, () => count(growth!.activeCreators), () => "Used the hub"),
      out("Error rate, 24 h", "health", !!fleet, () => share(fleet!.errors, fleet!.requests), () => `${count(fleet!.errors)} of ${plural(fleet!.requests, "request")}`),
    ]),
  ];
}

/** Each type of account with how many are new, in use and paying. */
function mix({ snap, accounts, now }: Ctx): Block[] {
  if (!accounts) return [];
  const products = tellsProducts(dataOf(snap.reports.skribenter.data?.roster) ?? []);
  const groups = [...ACCOUNT_TYPES.map((t) => t.id).filter((id) => id !== "house"), undefined];
  const all = accounts.filter((a) => a.type !== "house" && a.status !== "deleted");
  const lines = groups.flatMap((type) => {
    const of = all.filter((a) => a.type === type);
    if (of.length === 0) return [];
    const paying: Cell = of.some((a) => a.paying === undefined) ? "Unknown" : count(of.filter((a) => a.paying).length);
    return [{
      id: type ?? "unknown",
      ...(type ? { command: `packs skribb accounts --type ${type}` } : {}),
      cells: [typeLabel(type, products), count(of.length), share(of.length, all.length), count(of.filter((a) => isNew(a, now)).length), count(of.filter((a) => isActive(a, now)).length), paying],
    }];
  });
  return [table("What the accounts are", ["Type", { label: "Accounts", num: true }, { label: "Share", num: true, minor: true }, { label: "New, 30 d", num: true }, { label: "Active, 7 d", num: true }, { label: "Paying", num: true }], lines, "No accounts yet.")];
}

export function overviewBlocks(ctx: Ctx): Block[] {
  return [
    ...report("oversikt", ctx.snap.reports.oversikt, (o) =>
      area("Needs you", o.attention, (items) => [
        table("Needs you", ["What", "Where"], items.map((item, i) => {
          const tab = WHERE[item.kind] ?? "overview";
          return { id: `need-${i}`, cells: [attentionLine(item), label(tab)], ...(tab === "overview" ? {} : { command: tabCommand(tab) }) };
        }), "Nothing needs you."),
      ])),
    ...safely("Right now", () => headline(ctx)),
    ...safely("What the accounts are", () => mix(ctx)),
    ...safely("Requests", () => requestChart(ctx.snap.reports.helse.data)),
  ];
}
