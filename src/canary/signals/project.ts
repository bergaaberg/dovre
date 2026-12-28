/** Signals' pages: what stands, what's muted, what cleared, and the digests that went out. */
import { ago, stamp } from "../../format.ts";
import type { ActionHandler } from "../actions.ts";
import type { ActionDescriptor, Block, LeafBlock, TabItem } from "../blocks.ts";
import type { OperationSpec } from "../operations.ts";
import type { Entry, Pack, View } from "../pack.ts";
import type { PackContribution } from "../projections.ts";
import { phoneSurface } from "../push/surface.ts";
import { type Digest, isMuted, type Signal, type SignalsStore } from "./store.ts";

const ID = "signals";
const NAME = "Signals";
export const MUTE_MS = 86_400_000;
const TABS = ["muted", "resolved", "digests", "phone"] as const;
type Tab = "open" | (typeof TABS)[number];
const LABEL: Record<Tab, string> = { open: "Open", muted: "Muted", resolved: "Resolved", digests: "Digests", phone: "Phone" };
const commandOf = (tab: Tab) => (tab === "open" ? `packs ${ID}` : `packs ${ID} tab ${tab}`);
const showOf = (s: Signal) => `packs ${ID} show ${s.id}`;

export type SignalsState = { open: readonly Signal[]; resolved: readonly Signal[]; digests: readonly Digest[]; problem?: string };
export type SignalsInput = SignalsState & {
  now: number;
  timeZone: string;
  /** Whether a command still leads somewhere: a signal can outlive the record it's about. */
  opens?: (command: string) => boolean;
};

const OPERATIONS: readonly OperationSpec[] = [{
  id: "signals.tab",
  command: `packs ${ID} tab`,
  title: "Signals tab",
  summary: "Muted or resolved signals, the morning digests, or the devices that ring",
  pack: ID,
  params: [{ name: "tab", kind: "enum", values: [...TABS], help: TABS.join(", ") }],
}];

const BAD = { bad: "Problem", warn: "Needs a look" } as const;

function actionsOf(s: Signal, now: number): ActionDescriptor[] {
  if (s.resolvedAt !== null) return [];
  const muted = isMuted(s, now);
  const base = { target: { id: String(s.id) }, version: muted ? "muted" : "open" };
  return [
    muted
      ? { ...base, id: "unmute", op: "signals.unmute", label: "Unmute", question: "Show this signal in Now again, and let it ring?", writeKind: "signals.mute" }
      : { ...base, id: "mute", op: "signals.mute", label: "Mute for a day", question: "Keep this signal out of Now and off your phone for a day?", writeKind: "signals.mute" },
    // One from a pack clears when what it's about does, and would be back within five minutes.
    ...(s.origin === "report" ? [{ ...base, id: "resolve", op: "signals.resolve", label: "Resolve", question: "Mark this signal as dealt with?", writeKind: "signals.resolve" }] : []),
  ];
}

function entryOf(s: Signal, { now, timeZone }: SignalsInput): Entry {
  const muted = s.resolvedAt === null && isMuted(s, now);
  const group = s.resolvedAt !== null ? "Resolved" : muted ? "Muted" : "Open";
  return {
    id: String(s.id),
    title: s.title,
    group,
    note: `${s.sourceName} · ${s.resolvedAt === null ? `since ${ago(s.firstSeen, now)}` : `resolved ${ago(s.resolvedAt, now)}`}`,
    detail: s.note || s.title,
    blocks: [{
      kind: "properties",
      title: "Signal",
      fields: [
        { label: "Status", value: s.resolvedAt !== null ? "Resolved" : BAD[s.tone], tone: s.resolvedAt !== null ? "ok" : s.tone },
        { label: "From", value: s.sourceName },
        ...(s.note ? [{ label: "Says", value: s.note }] : []),
        { label: "First seen", value: stamp(s.firstSeen, timeZone) },
        { label: "Last seen", value: stamp(s.lastSeen, timeZone) },
        ...(s.count > 1 ? [{ label: "Raised", value: `${s.count} times` }] : []),
        ...(s.resolvedAt !== null ? [{ label: "Resolved", value: stamp(s.resolvedAt, timeZone) }] : []),
        ...(muted ? [{ label: "Muted until", value: stamp(s.mutedUntil!, timeZone) }] : []),
        ...(s.link ? [{ label: "Link", value: s.link, mono: true }] : []),
      ],
    }],
    actions: actionsOf(s, now),
  };
}

function listOf(title: string, signals: readonly Signal[], empty: string, now: number, resolved = false): LeafBlock {
  return {
    kind: "table",
    title,
    columns: [
      { key: "title", label: "Signal" },
      { key: "status", label: "Status" },
      { key: "from", label: "From", priority: "secondary" },
      { key: "when", label: resolved ? "Resolved" : "Since", priority: "secondary" },
    ],
    rows: signals.map((s) => ({
      id: String(s.id),
      command: showOf(s),
      cells: { title: s.title, status: resolved ? "Resolved" : BAD[s.tone], from: s.sourceName, when: ago(resolved ? s.resolvedAt! : s.firstSeen, now) },
      ...(resolved ? {} : { tones: { status: s.tone } }),
    })),
    empty,
  };
}

/** What only Signals knows of: reports from other Workers. What a pack flags, that pack puts in Now itself. */
function contributionsOf(open: readonly Signal[], input: SignalsInput): PackContribution {
  return {
    packId: ID,
    packName: NAME,
    ...(input.problem ? { stale: true, staleNote: input.problem } : {}),
    attention: open.filter((s) => s.origin === "report").map((s) => ({
      id: `${ID}-${s.id}`,
      kind: s.tone === "bad" ? "failed_checks" : "pending_decision",
      label: BAD[s.tone],
      title: s.title.slice(0, 120),
      note: s.sourceName,
      timestamp: s.lastSeen,
      command: showOf(s),
      icon: "alert",
    })),
  };
}

export function signalsPack(input: SignalsInput): Pack {
  const { now, timeZone, resolved, digests, problem } = input;
  const muted = input.open.filter((s) => isMuted(s, now));
  const open = input.open.filter((s) => !isMuted(s, now));
  const tabs = (active: Tab): Block => ({
    kind: "tabs",
    title: NAME,
    items: (["open", ...TABS] as const).map((t): TabItem => ({
      label: LABEL[t],
      command: commandOf(t),
      active: t === active,
      ...(t === "open" ? { count: open.length } : t === "muted" && muted.length > 0 ? { count: muted.length } : {}),
    })),
  });
  const body = (tab: Tab): LeafBlock =>
    tab === "open" ? listOf("Open", open, "Nothing needs a look.", now)
    : tab === "muted" ? listOf("Muted", muted, "Nothing is muted.", now)
    : tab === "phone" ? { kind: "surface", id: "phone", mount: "phone", title: "Phone", fallback: "Looking up your devices." }
    : tab === "resolved" ? listOf("Resolved", resolved, "Nothing has cleared yet.", now, true)
    : {
        kind: "table",
        title: "Morning digests",
        columns: [{ key: "day", label: "Day" }, { key: "title", label: "Digest" }, { key: "body", label: "Said", priority: "secondary" }],
        rows: digests.map((d) => ({ id: d.day, cells: { day: d.day, title: d.title, body: d.body } })),
        empty: "None yet. The first one goes out at 07:00.",
      };
  const page = (tab: Tab): Block[] => [
    tabs(tab),
    ...(problem ? [{ kind: "properties" as const, title: "Latest read", fields: [{ label: "Couldn't be read", value: problem, tone: "warn" as const }] }] : []),
    body(tab),
  ];
  const summary = open.length > 0 ? `${open.length} open` : "Nothing open";
  return {
    id: ID,
    name: NAME,
    icon: "alert",
    about: "What needs a look across your packs and Workers: it rings your phone once, stands until it clears, and is said again at 07:00.",
    summary,
    ...(open.length > 0 ? { badge: { text: String(open.length), tone: open.some((s) => s.tone === "bad") ? ("bad" as const) : ("warn" as const) } } : { badge: { text: "0", tone: "neutral" as const } }),
    entries: [...open, ...muted, ...resolved].map((s) => entryOf(s, input)),
    page: { blocks: page("open") },
    operations: OPERATIONS,
    surfaces: { phone: phoneSurface },
    contributions: contributionsOf(open, input),
    resolveView(command: string, view: View): View | undefined {
      const tab = TABS.find((t) => command === commandOf(t));
      return tab && { ...view, command, title: `${NAME} · ${LABEL[tab]}`, summary, blocks: page(tab) };
    },
    /** The way to what a signal is about, looked up when it's opened, because that can be gone by then. */
    async loadView(command, view) {
      const s = [...open, ...muted, ...resolved].find((x) => showOf(x) === command);
      if (!s?.command || !input.opens?.(s.command)) return undefined;
      const where: LeafBlock = { kind: "properties", title: "Where", fields: [{ label: s.sourceName, value: "Open what it's about", command: s.command }] };
      return { view: { ...view, blocks: [...(view.blocks ?? []), where] } };
    },
  };
}

export function createSignalsActionHandler(store: SignalsStore, now: () => number, onMutate?: () => Promise<void>): ActionHandler {
  return async (input, descriptor) => {
    const id = Number(descriptor.target?.id);
    const s = Number.isSafeInteger(id) ? await store.get(id) : undefined;
    if (!s || s.resolvedAt !== null) return { ok: false, message: "That signal isn't open any more, so nothing changed." };
    const ok =
      input.op === "signals.mute" ? await store.mute(id, now() + MUTE_MS)
      : input.op === "signals.unmute" ? await store.mute(id, null)
      : input.op === "signals.resolve" && s.origin === "report" ? await store.resolve(id)
      : undefined;
    if (ok === undefined) return { ok: false, message: `Unsupported action: ${input.op}` };
    if (!ok) return { ok: false, message: "That signal isn't open any more, so nothing changed." };
    await onMutate?.();
    return { ok: true, message: { "signals.mute": "Muted for a day.", "signals.unmute": "Unmuted.", "signals.resolve": "Resolved." }[input.op]! };
  };
}
