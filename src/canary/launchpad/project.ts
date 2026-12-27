/** Launchpad's pages: every connected app, one record each, and what they put in Now. */
import { type Block, type LeafBlock, type Tone, validateBlocks } from "../blocks.ts";
import { formatRelativeAge } from "../host/status.ts";
import type { Entry, Pack } from "../pack.ts";
import type { AttentionItem, PackContribution } from "../projections.ts";
import type { AppAlert, AppStatus } from "./apps.ts";

const ID = "launchpad";
const NAME = "Launchpad";
/** One missed read is a blip. */
const DOWN_AFTER = 2;

type State = { label: string; tone: Tone; group: "Needs a look" | "Running" };

const isDown = (a: AppStatus) => a.misses >= DOWN_AFTER || (a.misses > 0 && !a.last);
const urgent = (a: AppStatus): AppAlert[] => (a.last?.figures?.alerts ?? []).filter((x) => x.tone === "bad" || x.tone === "warn");

function stateOf(a: AppStatus): State {
  if (isDown(a)) return { label: "Not answering", tone: "bad", group: "Needs a look" };
  const tones = [a.last!.health.tone, ...urgent(a).map((x) => x.tone)];
  if (tones.includes("bad")) return { label: "Problem", tone: "bad", group: "Needs a look" };
  if (tones.includes("warn")) return { label: "Needs a look", tone: "warn", group: "Needs a look" };
  return a.last!.health.tone === "ok"
    ? { label: "Fine", tone: "ok", group: "Running" }
    : { label: "No checks yet", tone: "neutral", group: "Running" };
}

const said = (a: AppStatus): string =>
  isDown(a) ? a.error! : urgent(a)[0]?.title || a.last!.health.summary || "It says nothing more.";

function attentionOf(a: AppStatus, now: number): AttentionItem[] {
  const base = { timestamp: now, command: `packs ${ID} show ${a.id}`, icon: "alert" as const };
  const item = (key: string, tone: "bad" | "warn", label: string, title: string, note?: string): AttentionItem => ({
    ...base,
    id: `${ID}-${a.id}-${key}`,
    dedupeKey: `${ID}:${a.id}:${key}`,
    kind: tone === "bad" ? "failed_checks" : "pending_decision",
    label,
    title: `${a.name}: ${title}`.slice(0, 120),
    ...(note ? { note } : {}),
  });
  if (isDown(a)) return a.misses >= DOWN_AFTER ? [item("down", "bad", "Not answering", "not answering", a.error)] : [];
  const alerts = urgent(a).slice(0, 5).map((x) => item(`alert-${x.id}`, x.tone as "bad" | "warn", x.tone === "bad" ? "Problem" : "Needs a look", x.title));
  if (alerts.length > 0) return alerts;
  const { tone, summary } = a.last!.health;
  if (tone !== "bad" && tone !== "warn") return [];
  return [item(`health-${tone}`, tone, tone === "bad" ? "Problem" : "Needs a look", summary || "reports a problem")];
}

export function launchpadContributions(apps: readonly AppStatus[], now: number): PackContribution {
  return { packId: ID, packName: NAME, attention: apps.flatMap((a) => attentionOf(a, now)) };
}

function recordOf(a: AppStatus, now: number): LeafBlock[] {
  const state = stateOf(a);
  const { last } = a;
  const blocks: LeafBlock[] = [{
    kind: "properties",
    title: "Health",
    fields: [
      { label: "Status", value: state.label, tone: state.tone },
      ...(last?.health.summary && !isDown(a) ? [{ label: "Says", value: last.health.summary }] : []),
      ...(a.error ? [{ label: "Latest read failed", value: a.error, tone: "warn" as const }] : []),
      ...(a.error ? [{ label: "Last answered", value: last ? formatRelativeAge(last.at, now) : "Never" }] : []),
      ...(last?.figuresError ? [{ label: "Figures", value: last.figuresError, tone: "warn" as const }] : []),
      { label: "Connected through", value: a.via, mono: true },
    ],
  }];
  if (last?.figures?.metrics.length) blocks.push({ kind: "metrics", title: a.error ? "Figures, from its last answer" : "Figures", items: last.figures.metrics });
  if (last?.figures?.alerts.length) {
    blocks.push({
      kind: "table",
      title: a.error ? "Alerts, from its last answer" : "Alerts",
      columns: [{ key: "title", label: "Alert", priority: "primary" }, { key: "tone", label: "How bad", priority: "primary" }],
      rows: last.figures.alerts.map((x) => ({
        id: x.id,
        cells: { title: x.title, tone: { bad: "Problem", warn: "Needs a look", ok: "Fine", neutral: "Note" }[x.tone] },
        tones: { tone: x.tone },
      })),
    });
  }
  return blocks;
}

function entryOf(a: AppStatus, now: number): Entry {
  const state = stateOf(a);
  const base = { id: a.id, title: a.name, group: state.group };
  try {
    return { ...base, note: said(a), detail: said(a), blocks: validateBlocks(recordOf(a, now)) as LeafBlock[] };
  } catch {
    // One app's odd answer must not take the workspace with it.
    const note = "Its answer can't be shown.";
    return { ...base, note, detail: note, blocks: [{ kind: "properties", title: "Health", fields: [{ label: "Status", value: note, tone: "warn" }] }] };
  }
}

const START: Block = {
  kind: "section",
  title: "Start an app",
  note: "Run one of these in your dovre folder. It writes files, never over one that's there, and ends with the lines that connect the app here.",
  blocks: [{
    kind: "properties",
    fields: [
      { label: "New app", value: "pnpm launchpad new ../my-app", mono: true },
      { label: "App you already have", value: "pnpm launchpad adopt ../existing-app", mono: true },
    ],
  }],
};

export function launchpadPack(apps: readonly AppStatus[], now: number): Pack {
  const states = apps.map((a) => ({ a, state: stateOf(a), entry: entryOf(a, now) }));
  const look = states.filter((s) => s.state.group === "Needs a look");
  const ordered = [...look, ...states.filter((s) => s.state.group === "Running")];
  const count = `${apps.length} app${apps.length === 1 ? "" : "s"}`;
  return {
    id: ID,
    name: NAME,
    icon: "rocket",
    about: "The apps connected to this Dovre, how they're doing, and how to start another.",
    summary: apps.length === 0 ? "No apps connected" : look.length > 0 ? `${count} · ${look.length} to look at` : count,
    entries: ordered.map((s) => s.entry),
    page: {
      blocks: [
        {
          kind: "table",
          title: "Apps",
          columns: [
            { key: "app", label: "App", priority: "primary" },
            { key: "status", label: "Status", priority: "primary" },
            { key: "says", label: "Says", priority: "secondary" },
          ],
          rows: ordered.map(({ a, state, entry }) => ({
            id: a.id,
            command: `packs ${ID} show ${a.id}`,
            cells: { app: a.name, status: state.label, says: entry.note },
            tones: { status: state.tone },
          })),
          empty: "No apps are connected yet.",
        },
        START,
      ],
    },
    contributions: launchpadContributions(apps, now),
  };
}
