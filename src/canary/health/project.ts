/** Health's pages: how every watched app's last 24 hours went, one record each, and what that puts in Now. */
import { ago, bytes, count, hourOf, percent, when } from "../../format.ts";
import { type LeafBlock, type MetricItem, type TableRow, type Tone, validateBlocks } from "../blocks.ts";
import type { Entry, Pack } from "../pack.ts";
import type { ActivityItem, AttentionItem, PackContribution } from "../projections.ts";
import { safeOpsId, sanitizeOpsText } from "../text.ts";
import { addUp, type Deploy, type Hourly, sum } from "./cloudflare.ts";
import { type AppHealth, BAD_RATE, DAY_MS, errorsOf, type Health, isSurge, type Problem, requestsOf, usualOf, WARN_ERRORS } from "./gather.ts";
import type { Day, Latest } from "./store.ts";

const ID = "health";
const NAME = "Health";
const ABOUT = "How your apps ran the last 24 hours, from Cloudflare: requests, errors, deploys and databases, with the days before.";
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

export type HealthInput = {
  /** What stops Health from reading at all, such as a missing token. */
  setup?: string;
  latest?: Latest;
  days: ReadonlyMap<string, readonly Day[]>;
  now: number;
  timeZone: string;
};

type State = { label: string; tone: Tone; why?: string };

/** The days behind an app that a usual day is worked out from. */
const usual = (days: readonly Day[] = []) => usualOf(days.slice(-7).map((d) => d.requests));

function stateOf(a: AppHealth, days?: readonly Day[]): State {
  if (a.workers.length === 0) return { label: "No numbers", tone: "neutral" };
  const requests = requestsOf(a);
  const errors = errorsOf(a);
  const why = `${plural(errors, "error")} in ${plural(requests, "request")}`;
  if (requests > 0 && errors / requests >= BAD_RATE) return { label: "Failing", tone: "bad", why };
  if (errors >= WARN_ERRORS) return { label: "Errors", tone: "warn", why };
  const normal = usual(days);
  if (isSurge(requests, normal)) return { label: "Traffic jump", tone: "warn", why: `${count(requests)} requests, about ${Math.round(requests / normal!)} times a usual day` };
  return requests === 0 ? { label: "Quiet", tone: "neutral" } : { label: "Fine", tone: "ok" };
}

const needsLook = (s: State) => s.tone === "bad" || s.tone === "warn";
const RANK: Record<Tone, number> = { bad: 0, warn: 1, ok: 2, accent: 2, neutral: 3 };

const isDeploy = (d: Deploy | { problem: string } | null | undefined): d is Deploy => !!d && "at" in d;
const newest = (a: AppHealth) => a.workers.map((w) => w.deploy).filter(isDeploy).sort((x, y) => y.at - x.at)[0];

/** A plain deploy is the usual; a rollback, a secret or a setting is worth saying. */
function deployed(d: Deploy): string {
  const t = d.trigger?.toLowerCase() ?? "";
  return t.includes("rollback") ? "Rolled back" : t.includes("secret") ? "Secret changed" : t.includes("setting") ? "Settings changed" : "Deployed";
}

const PROBLEM: Record<Problem["id"], string> = { requests: "Requests and errors", sites: "Requests to static sites", databases: "Database sizes" };

function hourCharts(hourly: Hourly, hours: readonly number[], timeZone: string): LeafBlock[] {
  const labels = hours.map((h) => hourOf(h, timeZone));
  return [
    { kind: "chart", variant: "columns", title: "Requests per hour", labels, series: [{ label: "Requests", values: hourly.requests, tone: "accent" }] },
    ...(sum(hourly.errors) > 0
      ? [{ kind: "chart" as const, variant: "columns" as const, title: "Errors per hour", labels, series: [{ label: "Errors", values: hourly.errors, tone: "bad" as const }] }]
      : []),
  ];
}

const dayLabel = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).format(Date.parse(day));

function dayBlocks(days: readonly Day[]): LeafBlock[] {
  if (days.length === 0) return [];
  return [
    ...(days.length > 1
      ? [{ kind: "chart" as const, variant: "columns" as const, title: "Requests per day", labels: days.map((d) => dayLabel(d.day)), series: [{ label: "Requests", values: days.map((d) => d.requests), tone: "accent" as const }] }]
      : []),
    {
      kind: "table",
      title: "Day by day",
      columns: [
        { key: "day", label: "Day" },
        { key: "requests", label: "Requests", align: "right" },
        { key: "errors", label: "Errors", align: "right" },
        { key: "rate", label: "Failed", align: "right" },
      ],
      rows: [...days].reverse().map((d) => ({
        id: d.day,
        cells: { day: dayLabel(d.day), requests: count(d.requests), errors: count(d.errors), rate: percent(d.errors, d.requests) },
      })),
    },
  ];
}

function ownBlocks(a: AppHealth): LeafBlock[] {
  if (!a.own) return [];
  if ("problem" in a.own) return [{ kind: "properties", title: `From ${a.name}`, fields: [{ label: "Didn't answer", value: a.own.problem, tone: "warn" }] }];
  return a.own.cards.flatMap((c, i): LeafBlock[] => [
    { kind: "properties", title: c.title, fields: [...(c.subtitle ? [{ label: "About", value: c.subtitle }] : []), ...c.facts] },
    ...(c.items.length > 0
      ? [{
          kind: "table" as const,
          title: `${c.title}: details`,
          columns: [{ key: "title", label: "What" }, { key: "detail", label: "Detail", priority: "secondary" as const }],
          rows: c.items.map((x, j) => ({ id: `own-${i}-${j}`, cells: { title: x.title, detail: x.detail ?? "" } })),
        }]
      : []),
  ]);
}

function recordOf(a: AppHealth, state: State, h: Health, days: readonly Day[], input: HealthInput): LeafBlock[] {
  const { now, timeZone } = input;
  const last = newest(a);
  const group = (g: { name: string; members: string[]; many: boolean }) => (g.many ? `${g.name} (${g.members.length})` : g.name);
  const workers = a.workers.map((w, i): TableRow => {
    const requests = sum(w.hourly.requests);
    const errors = sum(w.hourly.errors);
    const unread = w.deploy && "problem" in w.deploy;
    return {
      id: `worker-${i}`,
      cells: {
        name: group(w),
        requests: count(requests),
        errors: count(errors),
        rate: percent(errors, requests),
        deploy: isDeploy(w.deploy) ? `${deployed(w.deploy)} ${when(w.deploy.at, now, timeZone)}` : unread ? "Couldn't be read" : w.many ? "—" : "Never",
      },
      tones: { ...(errors > 0 ? { errors: errors / requests >= BAD_RATE ? ("bad" as const) : ("warn" as const) } : {}), ...(unread ? { deploy: "warn" as const } : {}) },
    };
  });
  return [
    {
      kind: "properties",
      title: "Last 24 hours",
      fields: [
        { label: "Status", value: state.label, tone: state.tone },
        ...(state.why ? [{ label: "Why", value: state.why }] : []),
        ...(last ? [{ label: "Last change", value: `${deployed(last)} ${ago(last.at, now)}` }] : []),
        ...(a.site ? [{ label: "Site", value: a.site, mono: true }] : []),
      ],
    },
    ...(a.workers.length > 0
      ? [
          {
            kind: "table" as const,
            title: "Workers",
            columns: [
              { key: "name", label: "Worker" },
              { key: "requests", label: "Requests", align: "right" as const },
              { key: "errors", label: "Errors", align: "right" as const },
              { key: "rate", label: "Failed", align: "right" as const, priority: "secondary" as const },
              { key: "deploy", label: "Last change", priority: "secondary" as const },
            ],
            rows: workers,
          },
          ...hourCharts(addUp(a.workers.map((w) => w.hourly)), h.hours, timeZone),
        ]
      : []),
    ...ownBlocks(a),
    ...(a.databases?.length
      ? [{
          kind: "table" as const,
          title: "Databases",
          columns: [{ key: "name", label: "Database" }, { key: "size", label: "Size", align: "right" as const }],
          rows: a.databases.map((d, i) => ({ id: `db-${i}`, cells: { name: group(d), size: d.bytes === null ? "Not found" : bytes(d.bytes) } })),
        }]
      : []),
    ...dayBlocks(days),
  ];
}

type Seen = { app: AppHealth; state: State };
const seenOf = (h: Health, input: HealthInput): Seen[] => h.apps.map((app) => ({ app, state: stateOf(app, input.days.get(app.id)) }));

function entryOf({ app, state }: Seen, h: Health, input: HealthInput): Entry {
  const note = state.why ?? (app.workers.length > 0 ? `${plural(requestsOf(app), "request")}, ${plural(errorsOf(app), "error")}` : "No numbers");
  const base = { id: app.id, title: app.name, group: needsLook(state) ? "Needs a look" : "Running", note, detail: note };
  try {
    return { ...base, blocks: validateBlocks(recordOf(app, state, h, input.days.get(app.id) ?? [], input)) as LeafBlock[] };
  } catch {
    // One app's odd answer must not take the workspace with it.
    return { ...base, blocks: [{ kind: "properties", title: "Last 24 hours", fields: [{ label: "Status", value: "These numbers can't be shown.", tone: "warn" }] }] };
  }
}

/** What's wrong with the reading itself, said above the numbers it leaves out or makes old. */
function readingBlock(input: HealthInput): LeafBlock[] {
  const { latest, now, timeZone } = input;
  if (!latest) return [];
  const fields = latest.problems.map((p) => ({ label: `${PROBLEM[p.id]} couldn't be read`, value: p.text, tone: "warn" as const }));
  if (latest.holdUntil && latest.holdUntil > now) fields.push({ label: "Next try", value: `${hourOf(latest.holdUntil, timeZone)}, because Cloudflare asked Dovre to slow down`, tone: "warn" });
  if (fields.length > 0 && latest.health && latest.health.at < latest.triedAt) fields.push({ label: "These numbers are from", value: when(latest.health.at, now, timeZone), tone: "warn" });
  return fields.length > 0 ? [{ kind: "properties", title: "Latest read", fields }] : [];
}

function pageOf(h: Health, seen: readonly Seen[], input: HealthInput): LeafBlock[] {
  const { days, now, timeZone } = input;
  const measured = seen.filter((s) => s.app.workers.length > 0);
  const look = seen.filter((s) => needsLook(s.state)).length;
  const errors = sum(measured.map((s) => errorsOf(s.app)));
  const requests = sum(measured.map((s) => requestsOf(s.app)));
  const before = measured.map((s) => days.get(s.app.id)?.at(-1));
  const lastDay = before[0]?.day;
  // Only when every app's numbers were kept for that same day is their sum worth comparing with.
  const yesterday = lastDay && before.every((d) => d?.day === lastDay) ? `${count(sum(before.map((d) => d!.errors)))} on ${dayLabel(lastDay)}` : undefined;
  const items: MetricItem[] = [
    { label: "Need a look", value: `${look} of ${seen.length}`, tone: look > 0 ? (seen.some((s) => s.state.tone === "bad") ? "bad" : "warn") : "ok" },
    { label: "Errors", value: count(errors), ...(yesterday ? { note: yesterday } : {}) },
    { label: "Requests", value: count(requests), note: `${percent(errors, requests)} failed` },
  ];
  return [
    { kind: "metrics", title: "Last 24 hours", items },
    ...readingBlock(input),
    {
      kind: "table",
      title: "Apps",
      columns: [
        { key: "app", label: "App" },
        { key: "status", label: "Status" },
        { key: "requests", label: "Requests", align: "right" },
        { key: "errors", label: "Errors", align: "right" },
        { key: "rate", label: "Failed", align: "right", priority: "secondary" },
        { key: "deploy", label: "Last change", priority: "secondary" },
      ],
      rows: seen.map(({ app, state }) => {
        const none = app.workers.length === 0;
        const last = newest(app);
        return {
          id: app.id,
          command: `packs ${ID} show ${app.id}`,
          cells: {
            app: app.name,
            status: state.label,
            requests: none ? "—" : count(requestsOf(app)),
            errors: none ? "—" : count(errorsOf(app)),
            rate: none ? "—" : percent(errorsOf(app), requestsOf(app)),
            deploy: last ? `${deployed(last)} ${ago(last.at, now)}` : "—",
          },
          tones: { status: state.tone },
        };
      }),
      empty: "No apps to watch yet.",
    },
    ...(measured.length > 0 ? hourCharts(addUp(measured.flatMap((s) => s.app.workers.map((w) => w.hourly))), h.hours, timeZone) : []),
  ];
}

function contributionsOf(input: HealthInput, seen: readonly Seen[]): PackContribution {
  const { latest, now } = input;
  const base = { packId: ID, packName: NAME };
  if (!latest) return base;
  const unread = latest.problems.find((p) => p.id !== "databases");
  const attention = seen.filter((s) => needsLook(s.state)).map(({ app, state }): AttentionItem => ({
    id: `${ID}-${app.id}`,
    dedupeKey: `${ID}:${state.label === "Traffic jump" ? "surge:" : ""}${app.id}`,
    kind: state.tone === "bad" ? "failed_checks" : "pending_decision",
    label: state.label,
    title: `${app.name}: ${state.why}`.slice(0, 120),
    note: "Last 24 hours",
    timestamp: now,
    command: `packs ${ID} show ${app.id}`,
    icon: "health",
  }));
  const activity = seen.flatMap(({ app }) => app.workers.flatMap((w): ActivityItem[] => {
    if (!isDeploy(w.deploy) || now - w.deploy.at > DAY_MS) return [];
    return [{
      id: `${ID}-change-${safeOpsId(w.name)}`,
      title: `${sanitizeOpsText(w.name, 60)}: ${deployed(w.deploy).toLowerCase()}`,
      note: app.name,
      timestamp: w.deploy.at,
      command: `packs ${ID} show ${app.id}`,
      icon: "rocket",
    }];
  }));
  return { ...base, ...(unread ? { stale: true, staleNote: unread.text } : {}), attention, activity };
}

export function healthPack(input: HealthInput): Pack {
  const { latest, timeZone } = input;
  const base = { id: ID, name: NAME, icon: "health" as const, about: ABOUT };
  const h = latest?.health;
  if (input.setup || !h) {
    const why = input.setup ?? (latest ? "Cloudflare hasn't given any numbers yet." : "Nothing is read yet. The first numbers come within five minutes.");
    return {
      ...base,
      summary: input.setup ? "Not set up" : "No numbers yet",
      entries: [],
      page: { blocks: [{ kind: "properties", title: NAME, fields: [{ label: "Status", value: why, tone: input.setup || latest ? "warn" : "neutral" }] }, ...readingBlock(input)] },
      contributions: contributionsOf(input, []),
    };
  }
  const seen = seenOf(h, input).sort((a, b) => RANK[a.state.tone] - RANK[b.state.tone] || requestsOf(b.app) - requestsOf(a.app));
  const look = seen.filter((s) => needsLook(s.state)).length;
  return {
    ...base,
    summary: [look > 0 ? `${look} of ${plural(seen.length, "app")} ${look === 1 ? "needs" : "need"} a look` : plural(seen.length, "app"), `read ${when(h.at, input.now, timeZone)}`].join(" · "),
    entries: seen.map((s) => entryOf(s, h, input)),
    page: { blocks: pageOf(h, seen, input) },
    contributions: contributionsOf(input, seen),
  };
}
