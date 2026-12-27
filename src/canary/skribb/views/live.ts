/** Live: the last minutes on skribb.no, the newest as they happen, and today so far. */
import type { Block, LeafBlock } from "../../blocks.ts";
import { clock, count, plural, share } from "../format.ts";
import { cutShort, doorName, latest, lines, perMinute, signupsToday, sourceName, sum, todaySteps, trialsToday, wizardsToday } from "../live.ts";
import type { Live } from "../reports/puls.ts";
import { field } from "./customer.ts";
import { area, failed, metrics, safely, tabCommand, table } from "./kit.ts";

export type LivePick = { window: "1h" | "3h"; everything: boolean; own: boolean };

export function liveCommand(p: LivePick): string {
  const flags = `${p.window === "3h" ? " --window 3h" : ""}${p.everything ? " --show everything" : ""}${p.own ? " --visits all" : ""}`;
  return flags ? `packs skribb live${flags}` : tabCommand("live");
}

function pageViews(p: Live, m: ReturnType<typeof perMinute>): LeafBlock[] {
  return [{
    kind: "chart", variant: "stacked", title: `Page views, ${p.minutes > 60 ? `${Math.round(p.minutes / 60)} minutes` : "a minute"} at a time`,
    labels: m.starts.map((ms) => clock(ms)),
    series: [{ label: "Arrivals", values: m.arrivals, tone: "accent" }, { label: "From inside the site", values: m.views, tone: "neutral" }],
  }];
}

/** Everything about today, each part from its own read. */
function today(p: Live): Block[] {
  const visits = p.today.visits && "data" in p.today.visits ? p.today.visits.data : undefined;
  const steps = todaySteps(p);
  const doors = wizardsToday(p);
  const from = Object.entries(visits?.sources ?? {}).sort((a, b) => b[1] - a[1]);
  const bad = [p.today.visits, p.today.wizard].find((a) => a && "error" in a);
  return [
    ...(steps
      ? [table("Today, from arrival to account", ["Step", { label: "Times", num: true }, { label: "Of arrivals", num: true }], steps.map((s, i) => ({ id: `step-${i}`, cells: [s.label, count(s.value), i === 0 ? "" : share(s.value, steps[0]!.value)] })))]
      : bad && "error" in bad ? [failed("Today", bad.error)] : []),
    ...(from.length > 0
      ? [table("Where today's arrivals came from", ["From", { label: "Arrivals", num: true }, { label: "Share", num: true }], from.map(([key, n]) => ({ id: key, cells: [sourceName(key), count(n), share(n, sum(from.map(([, v]) => v)))] })))]
      : []),
    ...(doors.length > 0
      ? [table("Today's wizards", ["Wizard", { label: "Opened", num: true }, { label: "Saw the page", num: true }, { label: "Kept it", num: true }], doors.map((d) => ({ id: d.door, cells: [doorName(d.door).replace(/^./, (c) => c.toUpperCase()), count(d.opened), count(d.done), count(d.kept)] })))]
      : []),
  ];
}

export function liveBlocks(p: Live, pick: LivePick): Block[] {
  const to = (change: Partial<LivePick>) => liveCommand({ ...pick, ...change });
  return safely("Live", () => {
    const m = perMinute(p);
    const cut = cutShort(p);
    const newest = lines(p, pick.everything);
    const trials = trialsToday(p);
    const { hub } = p.today;
    const read = (a: Live["visits"] | Live["wizard"], n: number) => (a && "data" in a ? count(n) : "—");
    const broken = [p.visits, p.wizard, pick.everything ? p.hub : null, p.accounts].flatMap((a) => (a && "error" in a ? [a.error] : []));
    return [
      { kind: "tabs", title: "Window", items: (["1h", "3h"] as const).map((w) => ({ label: w === "1h" ? "Last hour" : "Last 3 hours", command: to({ window: w }), active: pick.window === w })) },
      metrics("Right now", [
        { label: "Arrivals, last 5 minutes", value: read(p.visits, latest(m.arrivals, 5, p.minutes)), note: `${read(p.visits, sum(m.arrivals))} in the window` },
        { label: "Wizard steps, last 5 minutes", value: read(p.wizard, latest(m.wizard, 5, p.minutes)), note: `${read(p.wizard, sum(m.wizard))} in the window` },
        { label: "New accounts today", value: "data" in p.accounts ? count(signupsToday(p)) : "—", note: trials > 0 ? `${plural(trials, "trial")} started` : "No trials started" },
        { label: "Hub views today", value: hub && "data" in hub ? count(hub.data) : "—" },
      ]),
      ...(!p.configured || cut.length > 0
        ? [{ kind: "properties" as const, title: "Not the whole picture", fields: [
            ...(!p.configured ? [field("Page views", "Skribb has no analytics token, so only new accounts can be read", { tone: "warn" })] : []),
            ...(cut.length > 0 ? [field("Busy", `Only the newest ${count(p.limit)} rows of ${cut.join(" and ")} came, so the oldest minutes are short`, { tone: "warn" })] : []),
          ] }]
        : []),
      ...(p.visits === null ? [] : area("Page views", p.visits, () => pageViews(p, m))),
      { kind: "tabs", title: "Show", items: [false, true].map((all) => ({ label: all ? "Everything" : "Key moments", command: to({ everything: all }), active: pick.everything === all })) },
      ...(broken.length > 0 ? [failed("Part of it", broken.join("; "))] : []),
      table("As it happens", ["Time", "What", "Page", { label: "About", minor: true }],
        newest.map((l, i) => ({ id: `line-${i}`, cells: [clock(l.ms), l.good ? { text: l.what, tone: "ok" as const } : l.what, l.path ?? "", l.note ?? ""] })), "Quiet. New rows show up within a minute or so."),
      ...today(p),
      {
        kind: "properties",
        title: "About these numbers",
        fields: [
          field("Rows, not people", "Skribb keeps no visitor ID, so two rows may be the same person"),
          field("Skribb's own visits", pick.own ? "Counted. Leave them out" : "Left out. Count them too", { command: to({ own: !pick.own }) }),
          field("Refreshes", "Every 15 seconds while the page is open"),
        ],
      },
    ];
  });
}
