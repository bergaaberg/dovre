/** What status.skribb.no says by hand: what's announced, one incident with its updates, and the page for a new one. */
import { type ActionDescriptor, type ActionField, type Block, BLOCK_LIMITS, type LeafBlock } from "../../blocks.ts";
import { plural, timeOf, when } from "../format.ts";
import type { Choice, Incident, StatusPage } from "../reports/status.ts";
import { SKRIBB_WRITE_KINDS as KINDS, sanitizeOpsText } from "../types.ts";
import { field } from "./customer.ts";
import { type Cell, type Ctx, failed, recordCommand, safely, tabCommand, table } from "./kit.ts";
import { letter, type RecordView } from "./mailbox.ts";

export const STATUS_TAB = tabCommand("status");
export const ANNOUNCE = "packs skribb announce";
const SITE = "status.skribb.no";

export const unreadStatus = (why: string): LeafBlock => failed("Status page", why);

const SUPPLIER: Record<string, Cell> = { ok: { text: "Normal", tone: "ok" }, redusert: { text: "Degraded", tone: "warn" }, nede: { text: "Down", tone: "bad" } };
const labelOf = (choices: readonly Choice[], id: string) => choices.find((c) => c.id === id)?.label ?? id;
const severity = (i: Incident, page: StatusPage): Cell => ({ text: labelOf(page.severities, i.severity), tone: i.resolvedAt ? "neutral" : i.severity === "nede" ? "bad" : "warn" });
const where = (i: Incident, page: StatusPage) => i.components.map((c) => labelOf([...page.core, ...page.dependencyComponents], c)).join(", ") || "Top of the page only";

function incidentsTable(ctx: Ctx, title: string, rows: Incident[], page: StatusPage, empty: string): LeafBlock {
  return table(title, ["Incident", "Severity", "Where", { label: "Started", minor: true }],
    rows.map((i) => ({ id: i.id, command: recordCommand("incident", i.id), cells: [sanitizeOpsText(i.title, 200, "(no headline)"), severity(i, page), where(i, page), when(i.startedAt, ctx.now)] })), empty);
}

export function statusBlocks(ctx: Ctx, page: StatusPage): Block[] {
  const { incidents } = page;
  const all = incidents && "data" in incidents ? incidents.data : undefined;
  const off = page.dependencies.filter((d) => d.status !== "ok").length;
  return safely("Status page", () => {
    const running = all?.filter((i) => !i.resolvedAt) ?? [];
    const closed = all?.filter((i) => i.resolvedAt) ?? [];
    return [
      {
        kind: "properties",
        title: `On ${SITE}`,
        fields: [
          incidents === null ? field("Announced", "Not configured: skribb-web lacks its STATUS_INCIDENTS binding", { tone: "warn" })
            : "error" in incidents ? field("Announced", `Couldn't be read: ${incidents.error}`, { tone: "bad" })
              : running.length > 0 ? field("Announced", plural(running.length, "running incident"), { tone: "warn" }) : field("Announced", "Nothing, so the page shows its measurements alone"),
          ...(page.dependencies.length === 0 ? [field("Suppliers", "The page's own measurements didn't answer", { tone: "warn" })]
            : [field("Suppliers", off > 0 ? `${off} of ${page.dependencies.length} not normal` : "All normal", { tone: off > 0 ? "warn" : "ok" })]),
          ...(all ? [field("Something to say?", "Write a new incident", { command: ANNOUNCE })] : []),
        ],
      },
      ...(running.length > 0 ? [incidentsTable(ctx, "Running", running, page, "None.")] : []),
      ...(page.dependencies.length > 0
        ? [table("Suppliers, as the page measures them", ["Supplier", "State"], page.dependencies.map((d) => ({ id: d.id, cells: [d.name, (Object.hasOwn(SUPPLIER, d.status) ? SUPPLIER[d.status] : undefined) ?? d.status] })))]
        : []),
      ...(all ? [incidentsTable(ctx, "Resolved", closed, page, "No resolved incidents.")] : []),
    ];
  });
}

const cap = (n: unknown, most: number) => (typeof n === "number" && Number.isInteger(n) && n > 0 ? Math.min(n, most) : most);
const message = (page: StatusPage, label: string, required: boolean): ActionField => ({ name: "text", label, kind: "textarea", maxLength: cap(page.bodyMax, 1_000), required });
/** Choices a form can carry; Skribb's own IDs all can. */
const usable = (choices: readonly Choice[]) => choices.filter((c) => /^[a-zA-Z0-9_-]{1,64}$/.test(c.id)).map((c) => ({ id: c.id, label: sanitizeOpsText(c.label, 60, c.id) }));

export function announceView(ctx: Ctx, page: StatusPage, all: Incident[]): RecordView {
  const running = all.filter((i) => !i.resolvedAt);
  const severities = usable(page.severities);
  const services = usable([...page.core, ...page.dependencyComponents]).slice(0, BLOCK_LIMITS.maxActionFields - 3);
  return {
    title: "New incident",
    summary: `For what ${SITE} can't measure`,
    blocks: [
      {
        kind: "properties",
        title: "Before you publish",
        fields: [
          field("Goes to", `${SITE}, within the minute and ahead of its measurements`),
          field("Headline", "What a reader notices, not what's broken on our side"),
          field("Where", "Tick what it's about. With nothing ticked it shows only at the top, which is right when everything is down."),
        ],
      },
      ...(running.length > 0 ? [incidentsTable(ctx, "Already running", running, page, "None.")] : []),
    ],
    actions: severities.length === 0 ? [] : [{
      id: "publish", op: KINDS.publishIncident, label: "Publish", writeKind: KINDS.publishIncident, tone: "accent",
      question: `Publish this on ${SITE} now?`,
      // Publishing twice, from two windows or by a second press, would show it twice.
      version: sanitizeOpsText(`${all.length} ${all[0]?.id ?? "none"}`),
      target: Object.fromEntries(services.map((s, i) => [`service_${i}`, s.id])),
      fields: [
        { name: "title", label: "Headline", kind: "text", required: true, maxLength: cap(page.titleMax, 500) },
        { name: "severity", label: "Severity", kind: "select", options: severities.map((s) => ({ value: s.id, label: s.label })), ...(severities.some((s) => s.id === "redusert") ? { defaultValue: "redusert" } : {}) },
        ...services.map((s, i): ActionField => ({ name: `service_${i}`, label: s.label, kind: "checkbox" })),
        message(page, "First message (optional): what's happening, and when you'll say more", false),
      ],
    }],
  };
}

export function incidentView(ctx: Ctx, i: Incident, page: StatusPage): RecordView {
  const { now } = ctx;
  const title = sanitizeOpsText(i.title, 110, "(no headline)");
  const updates = [...i.updates].sort((a, b) => (timeOf(b.at) ?? 0) - (timeOf(a.at) ?? 0)).slice(0, BLOCK_LIMITS.maxStreamEntries);
  const level = severity(i, page) as { text: string; tone: "bad" | "warn" | "neutral" };
  const action = (id: string, op: string, label: string, question: string, more: Partial<ActionDescriptor> = {}): ActionDescriptor => ({
    id, op, label, question, writeKind: op, version: sanitizeOpsText(`${i.id} ${i.resolvedAt ? "resolved" : "running"} ${i.updates.length}`), target: { id: i.id }, ...more,
  });
  const remove = action("delete", KINDS.deleteIncident, "Delete", "Delete it outright? It leaves the public history. That's for one posted by mistake, not for closing one.", { tone: "bad" });
  return {
    title,
    summary: i.resolvedAt ? `Resolved ${when(i.resolvedAt, now)}` : `Running since ${when(i.startedAt, now)}`,
    blocks: [
      {
        kind: "properties",
        title: `On ${SITE}`,
        fields: [
          field("Severity", level.text, { tone: level.tone }),
          field("Where", where(i, page)),
          field("Started", when(i.startedAt, now)),
          ...(i.resolvedAt ? [field("Resolved", when(i.resolvedAt, now))] : []),
          field("Status page", "Everything announced", { command: STATUS_TAB }),
        ],
      },
      ...(updates.length > 0
        ? [{
            kind: "stream" as const, id: "updates", title: "Messages, newest first", variant: "thread" as const,
            entries: updates.map((u, n) => ({ id: `update-${n + 1}`, role: "assistant" as const, label: "Published", text: letter(u.body), timestamp: when(u.at, now) })),
          }]
        : [{ kind: "properties" as const, title: "Messages", fields: [field("Published", "None yet, only the headline")] }]),
    ],
    actions: i.resolvedAt
      ? [action("reopen", KINDS.reopenIncident, "Reopen", `Show it as running on ${SITE} again?`), remove]
      : [
          action("update", KINDS.updateIncident, "Publish message", `Publish this message on ${SITE} now?`, { tone: "accent", fields: [message(page, "New message", true)] }),
          action("resolve", KINDS.resolveIncident, "Mark resolved", `Show it as resolved on ${SITE}?`, { fields: [{ name: "text", label: "Last word (optional)", kind: "text", maxLength: cap(page.bodyMax, 500), required: false }] }),
          remove,
        ],
  };
}
