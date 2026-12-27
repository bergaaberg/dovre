/**
 * Typed service-binding client for Skribb's `Ops` entrypoint (#691).
 */
import {
  createServiceClient,
  resolvePackSettings,
  type ResolvedSettings,
  type ServiceBinding,
  type ServiceEnvelope,
} from "../hosted.ts";
import { parseSnapshot, type SkribbSnapshot, stillFresh, withKept } from "./reports.ts";
import { type Email, parseEmail, parseSample, parseSamples, type SampleMail, type Samples } from "./reports/epost.ts";
import { type Ai, type BriefList, type Briefs, parseAi, parseBriefs } from "./reports/ki.ts";
import { type Customer, parseCustomer } from "./reports/kunde.ts";
import { type Box, type Mailbox, parseMailbox } from "./reports/postboks.ts";
import { type Live, type LiveQuery, parseLive } from "./reports/puls.ts";
import { parseVisibility, type Visibility, type VisibilityQuery } from "./reports/synlighet.ts";
import { parseStatusPage, type StatusPage } from "./reports/status.ts";
import { SKRIBB_SETTINGS } from "./types.ts";

const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,63}$/;

const MAIL_ID = /^[a-zA-Z0-9_-]{1,64}$/;

type Ack = { ok: true; message?: string };

function validateAck(raw: unknown): Ack {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (r.ok !== true) throw new Error(typeof r.error === "string" ? r.error : "Skribb rejected the request.");
  return { ok: true, ...(typeof r.message === "string" ? { message: r.message } : {}) };
}

export type SkribbClientOptions = {
  binding?: ServiceBinding;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  now?: () => number;
};

export function createSkribbClient(opts: SkribbClientOptions) {
  const now = opts.now ?? Date.now;
  const resolved = resolvePackSettings(SKRIBB_SETTINGS, opts.env ?? {});
  const secret = resolved.values.SKRIBB_OPS_SECRET;
  const service = createServiceClient({
    binding: opts.binding,
    timeoutMs: opts.timeoutMs,
    now,
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
  });

  const write = async (path: string, id: string, body: unknown): Promise<ServiceEnvelope<Ack>> =>
    ID_RE.test(id) ? service.postJson(`/ops/accounts/${id}/${path}`, body, validateAck) : { state: "error", error: "Invalid Skribb record ID." };

  const fetchMailbox = (box: Box): Promise<ServiceEnvelope<Mailbox>> => service.getJson(`/ops/mailbox?box=${box}`, parseMailbox);
  const mail = async (what: "messages" | "reports" | "applications" | "incidents", id: string, verb: string, body: unknown = {}): Promise<ServiceEnvelope<Ack>> =>
    MAIL_ID.test(id) ? service.postJson(`/ops/${what}/${id}/${verb}`, body, validateAck) : { state: "error", error: "Invalid Skribb record ID." };
  const markRead = (id: string) => mail("messages", id, "read");

  return {
    available: service.available,
    settings: (): ResolvedSettings => resolved,
    /** Every report, each with its own failure; `cached` stands in for the ones that failed or needn't be asked. */
    async fetchSnapshot(cached?: { data: SkribbSnapshot; fetchedAt: number }): Promise<ServiceEnvelope<SkribbSnapshot>> {
      const skip = stillFresh(cached?.data, now());
      const path = skip.length > 0 ? `/ops/snapshot?skip=${skip.join(",")}` : "/ops/snapshot";
      return service.getJson(path, (raw) => withKept(parseSnapshot(raw, now()), cached?.data, skip), cached);
    },
    /** Everything about one customer, matched exactly on address, handle or publication. */
    fetchCustomer: (query: string): Promise<ServiceEnvelope<Customer>> => service.getJson(`/ops/customer?q=${encodeURIComponent(query)}`, parseCustomer),
    setAccountStatus: (id: string, status: "active" | "paused") => write("status", id, { status }),
    /** Undoes a self-deletion while its 30 days run. */
    restoreAccount: (id: string, type: "writer" | "reader") => write("restore", id, { type }),
    /** Puts every publication the writer has on a package; an empty one takes it away. */
    setPlan: (id: string, plan: string) => write("plan", id, { plan }),
    fetchMailbox,
    markRead,
    archive: (id: string, archived: boolean) => mail("messages", id, "archive", { archived }),
    reply: (id: string, text: string) => mail("messages", id, "reply", { text }),
    moveReport: (id: string, status: string) => mail("reports", id, "move", { status }),
    grantAddress: (id: string) => mail("applications", id, "grant"),
    declineAddress: (id: string, reason: string) => mail("applications", id, "decline", { reason }),
    /** How the platform's mail gets delivered over these hours, the blocked addresses, and what came in. */
    fetchEmail: (hours: number): Promise<ServiceEnvelope<Email>> => service.getJson(`/ops/email?hours=${hours}`, parseEmail),
    /** Every mail Skribb sends, and one of them written from made-up facts. */
    fetchSamples: (): Promise<ServiceEnvelope<Samples>> => service.getJson("/ops/email/samples", parseSamples),
    fetchSample: (id: string, example?: string): Promise<ServiceEnvelope<SampleMail>> =>
      service.getJson(`/ops/email/samples/${encodeURIComponent(id)}${example ? `?example=${encodeURIComponent(example)}` : ""}`, parseSample),
    /** The latest rows from skribb.no, and today so far. */
    fetchLive: (q: LiveQuery): Promise<ServiceEnvelope<Live>> => service.getJson(`/ops/live?minutes=${q.minutes}&include=${q.include}`, parseLive),
    /** What Google shows skribb.no for, one page's searches too when it's named, and who fetches it. */
    fetchVisibility: (q: VisibilityQuery): Promise<ServiceEnvelope<Visibility>> =>
      service.getJson(`/ops/visibility?days=${q.days}${q.page ? `&page=${encodeURIComponent(q.page)}` : ""}`, parseVisibility),
    fetchAi: (): Promise<ServiceEnvelope<Ai>> => service.getJson("/ops/ai", parseAi),
    fetchBriefs: (list: BriefList): Promise<ServiceEnvelope<Briefs>> => service.getJson(`/ops/briefs?list=${list}`, parseBriefs),
    /** Marks a brief; it never publishes the post that waits for it. */
    moveBrief: (brief: { handle: string; slug: string; status: string }): Promise<ServiceEnvelope<Ack>> => service.postJson("/ops/briefs", brief, validateAck),
    /** What the public status page says by hand, and how its suppliers measure. */
    fetchStatus: (): Promise<ServiceEnvelope<StatusPage>> => service.getJson("/ops/status", parseStatusPage),
    publishIncident: (incident: { title: string; severity: string; services: string[]; text: string }): Promise<ServiceEnvelope<Ack>> => service.postJson("/ops/incidents", incident, validateAck),
    updateIncident: (id: string, text: string) => mail("incidents", id, "update", { text }),
    resolveIncident: (id: string, text: string) => mail("incidents", id, "resolve", { text }),
    reopenIncident: (id: string) => mail("incidents", id, "reopen"),
    deleteIncident: (id: string) => mail("incidents", id, "delete"),
    /** Every message that's unread when it's pressed, each as its own write, a few at a time. */
    async markAllRead(): Promise<ServiceEnvelope<Ack>> {
      const box = await fetchMailbox("inbox");
      if (box.state !== "ok") return { state: "error", error: `Nothing changed, because the inbox couldn't be read: ${box.state === "offline" ? box.reason : box.error}` };
      const { mail: read } = box.data;
      if (!read || "error" in read) return { state: "error", error: "Nothing changed, because the inbox couldn't be read." };
      const ids = read.data.filter((m) => m.readAt === null && m.archivedAt === null).map((m) => m.id);
      const done: ServiceEnvelope<Ack>[] = [];
      for (let i = 0; i < ids.length; i += 5) done.push(...(await Promise.all(ids.slice(i, i + 5).map(markRead))));
      const ok = done.filter((d) => d.state === "ok").length;
      const first = done.find((d) => d.state !== "ok");
      if (first) return { state: "error", error: `Marked ${ok} of ${ids.length} as read. ${first.state === "error" ? first.error : ""}`.trim() };
      return { state: "ok", data: { ok: true, message: ids.length === 0 ? "Nothing was unread." : `Marked ${ids.length} as read.` }, fetchedAt: now() };
    },
    unblockEmail: (address: string): Promise<ServiceEnvelope<Ack>> => service.postJson("/ops/email/unblock", { address }, validateAck),
  };
}

export type SkribbClient = ReturnType<typeof createSkribbClient>;
