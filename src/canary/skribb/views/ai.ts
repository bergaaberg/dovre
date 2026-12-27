/** AI: whether Skribb's two AI features can run and what they cost, and the image briefs autocontent waits for. */
import type { ActionDescriptor, Block, LeafBlock } from "../../blocks.ts";
import { count, when } from "../format.ts";
import { type Ai, BRIEF_LISTS, type Brief, type BriefList, type Briefs, type Move, type Switch } from "../reports/ki.ts";
import { SKRIBB_WRITE_KINDS as KINDS, sanitizeOpsText } from "../types.ts";
import { field } from "./customer.ts";
import { accountCommand, area, type Cell, type Ctx, failed, metrics, recordCommand, tabCommand, table } from "./kit.ts";
import { letter, type RecordView } from "./mailbox.ts";

const say = (words: Readonly<Record<string, string>>, key: string) => (Object.hasOwn(words, key) ? words[key]! : key);
/** Dollars, to a tenth of a cent under a dollar. */
const usd = (n: number) => `$${n.toFixed(n < 1 ? 3 : 2)}`;

const MODE: Record<string, string> = { on: "Everyone", off: "Nobody" };
const STATUS: Record<string, string> = {
  reading: "Reading", empty: "Empty", asking: "Asking", writing: "Writing", review: "In review", applying: "Applying", done: "Done", cancelled: "Cancelled", stopped: "Stopped",
};
const STOPPED: Record<string, string> = {
  paused: "The day's budget was spent", "run-budget": "Its own budget was spent", model: "A model call failed", "front-page": "The front page failed the check", refusals: "Three answers that weren't choices",
};

const blocked = (title: string, s: Switch): LeafBlock[] =>
  s.blocked ? [{ kind: "properties", title: `${title} can't run`, fields: [field("Closed for everyone", s.blocked, { tone: "bad" })] }] : [];
const openTo = (s: Switch) => ({ label: "Open to", value: sanitizeOpsText(say(MODE, s.mode), 60) });
const spent = (n: number, s: Switch) => ({
  label: "Spent today", value: usd(n), note: s.dailyBudgetUsd > 0 ? `Of ${usd(s.dailyBudgetUsd)}, by UTC day` : "No budget set",
  ...(s.dailyBudgetUsd > 0 && n >= s.dailyBudgetUsd ? { tone: "bad" as const } : {}),
});

function moveBlocks(moves: readonly Move[], now: number): Block[] {
  const stopped = moves.flatMap((m) => m.failed.map((f, i) => ({ id: `${m.id}-${i}`, cells: [m.domain, f.slug, f.why.join("; ") || "No reason stored"] })));
  return [
    table("Latest website moves", ["Domain", "State", "Cost", { label: "Pages", num: true }, { label: "Calls", num: true, minor: true }, { label: "Refused", num: true, minor: true }, { label: "Tokens out", num: true, minor: true }, { label: "Started", minor: true }],
      moves.map((m) => {
        const state: Cell = m.stoppedBecause ? { text: say(STOPPED, m.stoppedBecause), tone: "bad" } : say(STATUS, m.status);
        return { id: m.id, cells: [m.domain, state, usd(m.usd), count(m.pages), count(m.calls), count(m.refused), count(m.outputTokens), when(m.createdAt, now)] };
      }), "No moves yet."),
    ...(stopped.length > 0 ? [table("Pages that didn't make it", ["Domain", "Page", "Why"], stopped)] : []),
  ];
}

const briefsCommand = (list: BriefList) => `packs skribb briefs ${list}`;

export function aiBlocks({ now }: Ctx, ai: Ai): Block[] {
  const { assistant, siteMove } = ai;
  return [
    ...blocked("The assistant", assistant),
    ...area("The assistant", assistant.spentTodayUsd, (n) => [metrics("The assistant", [openTo(assistant), spent(n, assistant)])]),
    ...blocked("Moving a website", siteMove),
    ...area("Moving a website", siteMove.moves, (m) => [
      metrics("Moving a website", [
        openTo(siteMove), spent(m.spentTodayUsd, siteMove), { label: "Moves, 7 days", value: count(m.movesLastWeek) },
        { label: "Stopped, 7 days", value: count(m.stoppedLastWeek), ...(m.stoppedLastWeek > 0 ? { tone: "bad" as const } : {}) },
      ]),
      ...moveBlocks(m.recent, now),
    ]),
    { kind: "properties", title: "Images for autocontent", fields: [field("Briefs", "What each post's image should show", { command: briefsCommand("pending") })] },
  ];
}

const briefStatus = (b: Brief): string => BRIEF_LISTS.find((l) => l.id === b.status && l.id !== "all")?.label ?? b.status;

export function briefsBlocks({ now }: Ctx, page: Briefs, open: BriefList): Block[] {
  const n = "data" in page.counts ? page.counts.data : undefined;
  return [
    {
      kind: "tabs", title: "Briefs",
      items: BRIEF_LISTS.map((l) => ({ label: l.label, command: briefsCommand(l.id), active: l.id === open, ...(n ? { count: l.id === "all" ? n.total : n[l.id] } : {}) })),
    },
    ...("error" in page.counts ? [failed("How many there are", page.counts.error)] : []),
    ...area("Image briefs", page.items, (items) => [
      table(items.length >= page.limit ? `Image briefs, the first ${count(page.limit)}` : "Image briefs", ["Post", "Publication", "Standing", { label: "File name", minor: true }, { label: "Written", minor: true }],
        items.map((b) => ({
          id: b.id, command: recordCommand("brief", b.id),
          cells: [b.title, b.pubTitle || b.handle, b.hold === 1 ? { text: `${briefStatus(b)}, post held`, tone: "warn" as const } : briefStatus(b), b.filename, when(b.createdAt, now)],
        })), "No briefs here."),
    ]),
    { kind: "properties", title: "How it works", fields: [
      field("Making one", "Open a brief, make the image from its prompt, and upload it with the media-attach command"),
      field("Here", "You can mark a brief as attached or skip it. That never publishes a post."),
      field("Back", "Skribb's AI", { command: tabCommand("ai") }),
    ] },
  ];
}

const MOVES: Record<string, { to: string; label: string }[]> = {
  pending: [{ to: "attached", label: "Mark attached" }, { to: "skipped", label: "Skip" }],
  attached: [{ to: "pending", label: "Back to waiting" }, { to: "skipped", label: "Skip" }],
  skipped: [{ to: "pending", label: "Reopen" }],
};
/** Only a brief whose handle and slug are what they should be can be named in a write, or in a command to copy. */
const named = (b: Brief) => /^[a-z0-9-]{1,63}$/.test(b.handle) && /^[a-z0-9-]{1,200}$/.test(b.slug);

export function briefView(ctx: Ctx, b: Brief): RecordView {
  const { now } = ctx;
  const held = b.hold === 1;
  const then = b.releaseMode === "schedule" && b.scheduledFor ? `goes out ${when(b.scheduledFor, now)}` : "is published";
  return {
    title: sanitizeOpsText(b.title, 110, "(no title)"),
    summary: `Image brief for ${sanitizeOpsText(b.pubTitle || b.handle, 80)}`,
    blocks: [
      {
        kind: "properties",
        title: "The image",
        fields: [
          field("Standing", briefStatus(b)),
          ...(held ? [field("The post", `Written and approved, but a draft until its image is in. Then it ${then}.`, { tone: "warn" })] : []),
          field("File name", b.filename, { mono: true }),
          field("Alt text", b.altText),
          field("Format", `${b.aspect}, at least 1600 px wide, as jpg, png or webp`),
        ],
      },
      { kind: "stream", id: "prompt", title: "Prompt for the image generator", variant: "thread", entries: [{ id: "prompt", role: "assistant", label: "Prompt", text: letter(b.prompt) }] },
      {
        kind: "properties",
        title: "The post",
        fields: [
          field("Publication", b.pubTitle || b.handle, { command: accountCommand(ctx, { handle: b.handle }) }),
          ...(b.postType ? [field("Type", b.postType)] : []),
          ...(named(b) ? [field("Address", `${b.handle}.skribb.no/posts/${b.slug}`)] : []),
          field("Written", when(b.createdAt, now)),
          ...(b.attachedAt ? [field("Attached", when(b.attachedAt, now))] : []),
          ...(b.releasedAt ? [field("Released", when(b.releasedAt, now))] : []),
          ...(held && named(b) ? [field("Send it without", `media-release --handle ${b.handle} --slug ${b.slug}`, { mono: true })] : []),
          field("All briefs", "What else is waiting", { command: briefsCommand("pending") }),
        ],
      },
    ],
    actions: named(b) && Object.hasOwn(MOVES, b.status)
      ? MOVES[b.status]!.map((m): ActionDescriptor => ({
          id: m.to, op: KINDS.moveBrief, label: m.label, writeKind: KINDS.moveBrief, question: `Move this brief to ${m.to === "pending" ? "waiting" : m.to}?`,
          version: sanitizeOpsText(`${b.id} ${b.status}`), target: { handle: b.handle, slug: b.slug, status: m.to },
        }))
      : [],
  };
}
