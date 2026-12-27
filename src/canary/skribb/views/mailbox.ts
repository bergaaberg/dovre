/** Skribb's mailbox: its boxes, and one message, report or application with what can be done about it. */
import { type ActionDescriptor, type Block, BLOCK_LIMITS, type LeafBlock, type TabItem } from "../../blocks.ts";
import { count, day, kroner, plural, when } from "../format.ts";
import { type Application, BOXES, type Box, type Mailbox, type Message, type Report } from "../reports/postboks.ts";
import { SKRIBB_WRITE_KINDS as KINDS, sanitizeOpsText } from "../types.ts";
import { field } from "./customer.ts";
import { accountCommand, area, type Cell, type Ctx, customerCommand, failed, recordCommand, safely, table } from "./kit.ts";

export type RecordView = { title: string; summary: string; blocks: Block[]; actions: ActionDescriptor[] };

export const unreadBox = (why: string): LeafBlock => failed("Mailbox", why);

const personCommand = (ctx: Ctx, email: string) => accountCommand(ctx, { email }) ?? customerCommand(email);
const to = (m: Message) => (m.hub ? "The hub's contact form" : `${m.toLocalPart}@skribb.no`);

/** A letter as it was written, without what could redraw the page around it. */
export function letter(text: string): string {
  const clean = text.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  const max = BLOCK_LIMITS.maxThreadText - 100;
  return clean.length > max ? `${clean.slice(0, max)}\n\n(The rest is too long to show here.)` : clean || "(empty)";
}

/** The boxes, with what waits in each, over a box and over what was opened from it. */
export function boxTabs(page: Mailbox, open: Box): Block[] {
  const n = "data" in page.counts ? page.counts.data : undefined;
  const of: Partial<Record<Box, number>> = n ? { inbox: n.unread, reports: n.openReports, addresses: n.pendingHandles } : {};
  return [
    {
      kind: "tabs",
      title: "Boxes",
      items: BOXES.map((b): TabItem => ({
        label: b.label, command: `packs skribb mailbox ${b.id}`, active: b.id === open,
        ...(of[b.id] === undefined ? {} : { count: of[b.id]!, ...(of[b.id]! > 0 ? { tone: "warn" as const } : {}) }),
      })),
    },
    ...("error" in page.counts ? [failed("What's waiting", page.counts.error)] : []),
  ];
}

function standing(m: Message): Cell {
  if (m.forwardOutcome === "failed") return { text: m.readAt ? "Only copy" : "Unread, only copy", tone: "bad" };
  if (!m.readAt) return { text: "Unread", tone: "accent" };
  return m.replies.length > 0 ? plural(m.replies.length, "reply", "replies") : "Read";
}

const categoryLabel = (r: Report, page: Mailbox) => page.categories.find((c) => c.key === r.category)?.label ?? r.category;
const REPORT: Record<string, string> = { new: "Open", handled: "Handled", dismissed: "Dismissed" };
const reportStatus = (r: Report) => (Object.hasOwn(REPORT, r.status) ? REPORT[r.status]! : r.status);

const APPLICATION: Record<string, string> = {
  pending: "Waiting", approved: "Granted, not paid", granted: "Paid, not used yet", claimed: "In use", declined: "Declined", expired: "Expired",
};
const applicationStatus = (a: Application) => (a.lapsed ? "Expired" : Object.hasOwn(APPLICATION, a.status) ? APPLICATION[a.status]! : a.status);

export function boxBlocks(ctx: Ctx, page: Mailbox, box: Box): Block[] {
  const { now } = ctx;
  const mail = (empty: string) =>
    area("Messages", page.mail ?? undefined, (all) => [
      table(box === "inbox" ? "Messages" : "Archived", ["Subject", "From", "Standing", { label: "To", minor: true }, { label: "Came", minor: true }],
        all.map((m) => ({ id: m.id, command: recordCommand("message", m.id), cells: [sanitizeOpsText(m.subject, 200, "(no subject)"), m.fromAddress, standing(m), to(m), when(m.createdAt, now)] })), empty),
    ]);
  const reports = (title: string, rows: Report[], empty: string) =>
    table(title, ["About", "Address", "Status", { label: "Came", minor: true }],
      rows.map((r) => ({ id: r.id, command: recordCommand("report", r.id), cells: [categoryLabel(r, page), r.url, reportStatus(r), when(r.createdAt, now)] })), empty);
  const applications = (title: string, rows: Application[], empty: string) =>
    table(title, ["Address", "Writer", "Status", { label: "Applied", minor: true }],
      rows.map((a) => ({ id: a.id, command: recordCommand("application", a.id), cells: [`${a.handle}.skribb.no`, a.writerName ?? a.writerEmail, applicationStatus(a), when(a.createdAt, now)] })), empty);
  const body: Record<Box, () => Block[]> = {
    inbox: () => mail("No messages."),
    archive: () => mail("The archive is empty."),
    reports: () => area("Reports", page.reports ?? undefined, (r) => [
      reports("Open reports", r.open, "No open reports."),
      ...(r.closed.length > 0 ? [reports("Recently closed", r.closed, "None.")] : []),
    ]),
    addresses: () => area("Reserved addresses", page.handles ?? undefined, (h) => [
      applications("Waiting for a decision", h.pending, "No applications waiting."),
      ...(h.decided.length > 0 ? [applications("Decided", h.decided, "None.")] : []),
    ]),
  };
  return [...safely("Boxes", () => boxTabs(page, box)), ...body[box]()];
}

/** The inbox's one batch: everything unread. */
export function boxActions(page: Mailbox, box: Box): ActionDescriptor[] {
  const unread = box === "inbox" && page.mail && "data" in page.mail ? page.mail.data.filter((m) => m.readAt === null).length : 0;
  return unread === 0 ? [] : [{
    id: "read-all", op: KINDS.markRead, label: "Mark all read", question: `Mark ${plural(unread, "message")} as read?`, writeKind: KINDS.markRead, version: "inbox",
  }];
}

export function messageView(ctx: Ctx, m: Message, page: Mailbox): RecordView {
  const { now } = ctx;
  const { hub } = m;
  const from = sanitizeOpsText(m.fromAddress, 120);
  const plans = (hub?.plans ?? "").split(",").map((p) => p.trim()).filter(Boolean).join(", ") || "No package";
  const as = `${sanitizeOpsText(m.toLocalPart, 60)}@skribb.no`;
  const action = (id: string, op: string, label: string, question: string, more: Partial<ActionDescriptor> = {}): ActionDescriptor => ({
    id, op, label, question, writeKind: op, version: sanitizeOpsText(`${m.id} ${m.readAt ? "read" : "unread"} ${m.archivedAt ? "archived" : "inbox"} ${m.replies.length}`), target: { id: m.id }, ...more,
  });
  return {
    title: sanitizeOpsText(m.subject, 110, "(no subject)"),
    summary: `From ${from}, ${when(m.createdAt, now)}`,
    blocks: [
      {
        kind: "stream",
        id: "thread",
        title: "Message",
        variant: "thread",
        entries: [
          { id: "original", role: "user", label: from, text: letter(m.body), timestamp: when(m.createdAt, now) },
          ...m.replies.slice(0, BLOCK_LIMITS.maxStreamEntries - 1).map((r, i) => ({
            id: `reply-${i + 1}`, role: "assistant" as const, label: sanitizeOpsText(`You, as ${r.fromLocalPart}@skribb.no`), text: letter(r.body), timestamp: when(r.createdAt, now),
          })),
        ],
      },
      {
        kind: "properties",
        title: "About it",
        fields: [
          field("From", m.fromAddress, { command: personCommand(ctx, m.fromAddress) }),
          field("To", to(m)),
          field("Standing", `${m.readAt ? `Read ${when(m.readAt, now)}` : "Unread"}${m.archivedAt ? `, archived ${when(m.archivedAt, now)}` : ""}`),
          ...(hub
            ? [
                field("Package", `${plans}${hub.paying ? "" : ", not paying"}`),
                field("Site", hub.subdomain ? `${hub.subdomain}.skribb.no` : hub.publicationId ? "Deleted" : "None"),
                ...(hub.fromPath ? [field("Written on", hub.fromPath, { mono: true })] : []),
              ]
            : []),
          ...(m.forwardOutcome === "failed" ? [field("Forwarding", "Failed, so this is the only copy", { tone: "bad" })] : []),
          ...(m.machineSender ? [field("Reply", "Not possible: the sender is a machine address that nobody reads")] : []),
        ],
      },
    ],
    actions: [
      ...(m.machineSender
        ? []
        : [action("reply", KINDS.replyMail, "Send reply", `Send this to ${from} from ${m.hub ? "post@skribb.no" : as}? The original is quoted below it.`, {
            tone: "accent",
            fields: [{ name: "text", label: "Your reply", kind: "textarea", required: true, maxLength: cap(page.maxReplyChars, 10_000) }],
          })]),
      ...(m.readAt ? [] : [action("read", KINDS.markRead, "Mark read", "Mark it as read?")]),
      m.archivedAt
        ? action("unarchive", KINDS.archiveMail, "Move to inbox", "Move it back to the inbox?", { target: { id: m.id, archived: "no" } })
        : action("archive", KINDS.archiveMail, "Archive", "Archive it?", { target: { id: m.id, archived: "yes" } }),
    ],
  };
}

const cap = (n: unknown, fallback: number) => (typeof n === "number" && Number.isInteger(n) && n > 0 ? Math.min(n, BLOCK_LIMITS.maxTextarea) : fallback);

export function reportView(ctx: Ctx, r: Report, page: Mailbox): RecordView {
  const open = r.status === "new";
  const move = (status: string, label: string, question: string): ActionDescriptor => ({
    id: `move-${status}`, op: KINDS.moveReport, label, question, writeKind: KINDS.moveReport, version: sanitizeOpsText(`${r.id} ${r.status}`), target: { id: r.id, status },
  });
  return {
    title: sanitizeOpsText(categoryLabel(r, page), 110),
    summary: `Reported ${when(r.createdAt, ctx.now)}`,
    blocks: [{
      kind: "properties",
      title: "Report",
      fields: [
        field("Address", r.url, { mono: true }),
        field("What they wrote", r.note ?? "Nothing"),
        field("Reported by", r.reporterEmail ?? "Not said", r.reporterEmail ? { command: personCommand(ctx, r.reporterEmail) } : {}),
        field("Status", reportStatus(r)),
        field("Next", "This is only the worklist. Contacting the writer or taking the content down happens elsewhere."),
      ],
    }],
    actions: open ? [move("handled", "Mark handled", "Mark it as handled?"), move("dismissed", "Dismiss", "Dismiss it?")] : [move("new", "Reopen", "Reopen it?")],
  };
}

export function applicationView(ctx: Ctx, a: Application, page: Mailbox): RecordView {
  const { now } = ctx;
  const address = sanitizeOpsText(`${a.handle}.skribb.no`, 80);
  const version = sanitizeOpsText(`${a.id} ${a.status}`);
  const days = plural(page.grantWindowDays, "day");
  return {
    title: address,
    summary: applicationStatus(a),
    blocks: [{
      kind: "properties",
      title: "Application",
      fields: [
        { label: "Reason", value: sanitizeOpsText(a.reason, 500, "None given") },
        field("Writer", `${a.writerName ? `${a.writerName}, ` : ""}${a.writerEmail}`, { command: accountCommand(ctx, { id: a.writerId }) ?? personCommand(ctx, a.writerEmail) }),
        field("Today", `${a.publicationTitle} (${a.publicationSubdomain}.skribb.no)`),
        field("Status", applicationStatus(a)),
        field("Fee", `${kroner(a.feeOre)}${a.paidAt ? `, paid ${when(a.paidAt, now)}` : ""}`),
        field("Applied", when(a.createdAt, now)),
        ...(a.decidedAt ? [field("Decided", `${when(a.decidedAt, now)}${a.decidedBy ? ` by ${a.decidedBy}` : ""}`)] : []),
        ...(a.decisionNote ? [field("Told the writer", a.decisionNote)] : []),
        ...(a.claimExpiresAt ? [field("Deadline", day(a.claimExpiresAt, now))] : []),
      ],
    }],
    actions: a.status !== "pending" ? [] : [
      {
        id: "grant", op: KINDS.grantAddress, label: "Grant", writeKind: KINDS.grantAddress, version, tone: "ok", target: { id: a.id },
        question: `Give ${address} to this writer? They're told by email and get ${days} to pay ${kroner(a.feeOre)} and switch.`,
      },
      {
        id: "decline", op: KINDS.declineAddress, label: "Decline", writeKind: KINDS.declineAddress, version, tone: "bad", target: { id: a.id },
        question: `Decline ${address}? The writer is sent your reason as you wrote it.`,
        fields: [{ name: "reason", label: "Why not (the writer reads this)", kind: "textarea", required: true, maxLength: cap(page.maxNoteChars, 600) }],
      },
    ],
  };
}
