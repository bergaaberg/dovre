/** Growth: whether creators arrive, get going, come back and pay, and where the rest stop. */
import type { Block, LeafBlock } from "../../blocks.ts";
import { count, day, plural, share, signedCount } from "../format.ts";
import { dataOf } from "../reports/area.ts";
import type { FirstAudience, FirstAudienceCount, FirstWeek, FirstWeekCount, Funnel, SignupGroup, SignupSplit, Vekst } from "../reports/vekst.ts";
import { inProductOrder, planLabel, productLabel, sourceLabel, wishLabel } from "../signup.ts";
import { area, type Cell, chart, type Col, type Ctx, metrics, report, safely, section, table } from "./kit.ts";
import { arrivalBlocks } from "./growth-arrivals.ts";

const num = (label: string, minor = false): Col => ({ label, num: true, minor });
const tenth = (d: number | null) => (d === null ? "—" : `${Math.round(d * 10) / 10} d`);

function numbers(v: Vekst): Block {
  const h = dataOf(v.funnel)?.headline;
  const week = dataOf(v.funnel)?.firstWeek?.total;
  const known = week ? week.accounts - week.returnUnknown : 0;
  if (!h) return metrics("Right now", [{ label: "New creators, 7 days", value: "—", note: "Couldn't be read" }]);
  return metrics("Right now", [
    { label: "New creators, 7 days", value: count(h.newThisWeek), note: `${signedCount(h.newThisWeek - h.newWeekBefore)} on the week before` },
    { label: "Published, 28 days", value: share(h.recentLive, h.recentSignups), note: `${count(h.recentLive)} of ${plural(h.recentSignups, "signup")}` },
    { label: "Active creators, 7 days", value: count(h.activeCreators), note: "Used the hub" },
    week && { label: "Came back in their first week", value: share(week.returned, known), note: `Of ${plural(known, "account")} we can tell for` },
    { label: "On trial", value: count(h.trials), note: `${count(h.trialsPaying)} already pay` },
  ]);
}

function funnelBlocks(f: Funnel): Block[] {
  const c = f.recent;
  const step = (id: string, label: string, n: number, of: number, what: string) => ({ id, cells: [label, count(n), of > 0 ? `${share(n, of)} of ${what}` : "—", share(n, c.signups)] });
  const left = f.excluded.house + f.excluded.granted > 0 ? ` Left out: ${count(f.excluded.house)} of Skribb's own and ${count(f.excluded.granted)} on a plan given by hand.` : "";
  return [
    section("How far they got", `Creators who signed up in the last 28 days, each counted once.${left}`, [
      table(undefined, ["Step", num("Creators"), "Of the step before", num("Of everyone")], [
        { id: "signups", cells: ["Signed up", count(c.signups), "", ""] },
        step("publication", "Has a publication", c.withPublication, c.signups, "signups"),
        step("live", "Published a post or a page", c.live, c.withPublication, "those"),
        step("reached", "Has a subscriber or a domain", c.reached, c.live, "those"),
        step("trial", "Started a trial", c.trial, c.signups, "signups"),
        step("paying", "Pays now", c.paying, c.signups, "signups"),
        ...(c.domainOnly !== undefined ? [step("domain", "Only bought a domain", c.domainOnly, c.signups, "signups")] : []),
      ]),
    ]),
    table("By the week they signed up", ["Week", num("Creators"), num("Published"), num("Reached someone"), num("Pay"), num("Active now"), num("To first post", true)],
      f.cohorts.map((w) => ({ id: `week-${w.weekStart}`, cells: [`Week ${w.week}`, count(w.signups), share(w.live, w.signups), share(w.reached, w.signups), share(w.paying, w.signups), share(w.activeNow, w.signups), tenth(w.medianDaysToFirstPost)] })), "No weeks yet."),
  ];
}

/** A share of the accounts we know about, with how many we don't. */
const known = (n: number, all: number, unknown: number): string => `${share(n, all - unknown)}${unknown > 0 ? ` (${count(unknown)} unknown)` : ""}`;

function byProductTable<T extends { accounts: number }>(cols: Col[], totals: T, products: Record<string, T>, cells: (c: T) => Cell[]): LeafBlock {
  const rows = inProductOrder(products).filter(([k, c]) => k !== "unknown" || c.accounts > 0);
  return table(undefined, ["Product", num("Accounts"), ...cols], [["", totals] as [string, T], ...rows].map(([k, c]) => ({
    id: k || "all", cells: [k ? productLabel(k) : "Everyone", count(c.accounts), ...cells(c)],
  })));
}

function firstWeekBlock(w: FirstWeek): Block {
  const shop = w.preStripe && w.preStripe.viewed > 0 ? ` ${plural(w.preStripe.viewed, "shop")} previewed an item before connecting Stripe.` : "";
  return section("First week, by product", `Accounts at least a week old. Used means a website that can be shared, a shop item viewed, a post previewed or a newsletter test sent.${shop}`, [
    byProductTable<FirstWeekCount>([num("Used it"), num("Came back"), num("Published")], w.total, w.products, (c) => [
      known(c.firstUse, c.accounts, c.firstUseUnknown), known(c.returned, c.accounts, c.returnUnknown), share(c.published, c.accounts),
    ]),
  ]);
}

function firstAudienceBlock(a: FirstAudience): Block {
  return section("First audience, by product", "In the first seven days. Unpublishing later can lower these, so read them as at least this many.", [
    byProductTable<FirstAudienceCount>([num("Published"), num("Second post"), num("Subscriber"), num("Both"), num("Still active", true), num("Imported a list", true)], a.total, a.products, (c) =>
      [c.published, c.secondPost, c.confirmed, c.publishedAndConfirmed, c.stillActive, c.imported].map((n) => share(n, c.accounts))),
  ]);
}

function splitsBlock(s: SignupSplit): Block {
  const cols = (what: string): Col[] => [what, num("Accounts"), num("Agreement", true), num("Welcome done"), num("Published"), num("Pay"), num("Passkey", true)];
  const lines = (groups: SignupGroup[], label: (key: string) => string) =>
    groups.map((g, i) => ({ id: `split-${i}`, cells: [label(g.key), count(g.created), ...[g.agreement, g.finished, g.published, g.paying, g.passkey].map((n) => share(n, g.created))] }));
  const some = (what: string, groups: SignupGroup[], label: (key: string) => string) => (groups.length > 0 ? [table(undefined, cols(what), lines(groups, label))] : []);
  return section("What they said at signup", `${plural(s.total.created, "account")} in the last 28 days, and the share of each group that got to each step.`, [
    ...some("Wanted a domain", s.domainWish, wishLabel),
    ...some("Made", s.product, (k) => productLabel(k, "No publication yet")),
    ...some("Came from", s.source, sourceLabel),
    ...some("Plan they picked", s.planWish, planLabel),
    ...some("Also wanted", s.ticks, (k) => productLabel(k, "Nothing else")),
  ]);
}

export function growthBlocks({ snap, now }: Ctx): Block[] {
  return report("vekst", snap.reports.vekst, (v) => {
    const f = dataOf(v.funnel);
    return [
      ...safely("Right now", () => [numbers(v)]),
      ...safely("Active creators", () => chart("Active creators, seven days at a time", "sparkline", v.activity.map((a) => day(a.day, now)), "Active", v.activity.map((a) => a.active7d))),
      ...area("How far they got", v.funnel, funnelBlocks),
      ...safely("First week, by product", () => (f?.firstWeek ? [firstWeekBlock(f.firstWeek)] : [])),
      ...safely("First audience, by product", () => (f?.firstAudience ? [firstAudienceBlock(f.firstAudience)] : [])),
      ...area("What they said at signup", v.signups, (s) => (s.total.created > 0 ? [splitsBlock(s)] : [])),
      ...arrivalBlocks(v, now),
    ];
  });
}
