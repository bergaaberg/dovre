/**
 * Skribb's Workers RPC `Ops` entrypoint as the HTTP `ServiceBinding` the client speaks:
 * `GET /ops/snapshot[?skip=a,b]` reads the reports, `GET /ops/customer?q=` one customer,
 * `GET /ops/mailbox?box=` one box, `GET /ops/status` what the status page says by hand,
 * `GET /ops/email?hours=` how mail gets delivered, `GET /ops/email/samples[/:id]` the mails,
 * `GET /ops/live`, `/ops/visibility`, `/ops/ai` and `/ops/briefs` those pages, and the
 * POSTs in `rpc-writes.ts` write as the operator Access verified (never one from a form).
 */
import { currentActor } from "../../actor.ts";
import type { ServiceBinding } from "../hosted.ts";
import { type WriteMethod, whyNot, writeFor, type Written } from "./rpc-writes.ts";
import { EMAIL_WINDOWS } from "./reports/epost.ts";
import { BRIEF_LISTS } from "./reports/ki.ts";
import { VISIBILITY_DAYS } from "./reports/synlighet.ts";
import { BOXES } from "./reports/postboks.ts";
import { REPORTS, REPORT_NAMES, type ReportName } from "./reports.ts";

/** Read when a page is opened, not with the snapshot. */
type OnDemand = "kunde" | "postboks" | "status" | "epost" | "eposter" | "puls" | "synlighet" | "ki" | "autocontentMedia";
type Method = (...args: unknown[]) => Promise<unknown>;
export type SkribbRpc = Partial<Record<ReportName | OnDemand | WriteMethod, Method>>;

const READ_MS = 7_000;
/** Somebody is waiting for the page these are read for. */
const PAGE_MS = 5_000;
const WRITE_MS = 20_000;
/** A missing method, as a plain call and as Workers RPC say it. */
const MISSING = /is not a function|does not implement the method/i;

const json = (body: unknown, status = 200) => Response.json(body, { status });
const why = (err: unknown) => (err instanceof Error ? err.message : "Skribb failed.");

async function within<T>(ms: number, run: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`No answer in ${ms / 1000} seconds.`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const REFUSED: Record<string, string> = {
  denied: "Skribb refused: you aren't on its operator list.",
  invalid: "Skribb didn't understand the request.",
};

/** What Live, Visibility, AI and the briefs ask Skribb, from an address the client builds. */
function pageAsk(url: URL): { method: OnDemand; ask: Record<string, string | number>; missing: string } | undefined {
  const get = (name: string) => url.searchParams.get(name) ?? "";
  if (url.pathname === "/ops/live") {
    return { method: "puls", ask: { minutes: get("minutes") === "180" ? 180 : 60, include: get("include") === "all" ? "all" : "external" }, missing: "Skribb can't show what's live yet." };
  }
  if (url.pathname === "/ops/visibility") {
    const days = VISIBILITY_DAYS.find((d) => d === get("days")) ?? "90";
    const page = get("page").slice(0, 200);
    return { method: "synlighet", ask: { days: Number(days), ...(page.startsWith("/") ? { page } : {}) }, missing: "Skribb can't show its visibility yet." };
  }
  if (url.pathname === "/ops/ai") return { method: "ki", ask: {}, missing: "Skribb can't show its AI figures yet." };
  const list = url.pathname === "/ops/briefs" && BRIEF_LISTS.find((l) => l.id === get("list"));
  return list ? { method: "autocontentMedia", ask: { status: list.id }, missing: "Skribb can't show its image briefs yet." } : undefined;
}

/** Wraps an RPC `Ops` binding. A binding that already speaks HTTP passes through; no binding is undefined. */
export function adaptSkribbRpc(raw: unknown, opts: { now?: () => number; readMs?: number } = {}): ServiceBinding | undefined {
  if (!raw || (typeof raw !== "object" && typeof raw !== "function")) return undefined;
  const http = raw as ServiceBinding;
  const ops = raw as Record<string, Method>;
  // An RPC stub answers to any name, so only a real HTTP binding lacks `helse`.
  if (typeof ops.helse !== "function" && typeof http.fetch === "function") return http;
  const now = opts.now ?? Date.now;

  const read = async (name: ReportName) => {
    try {
      const data = await within(opts.readMs ?? READ_MS, async () => ops[name]!(REPORTS[name].ask));
      return { data };
    } catch (err) {
      return { error: MISSING.test(why(err)) ? "Skribb doesn't have this report yet." : why(err) };
    }
  };

  const write = async (path: string, init?: RequestInit): Promise<Response> => {
    const operator = currentActor()?.email?.trim().toLowerCase();
    if (!operator) return json({ ok: false, error: "No signed-in operator." });
    let body: unknown;
    try {
      body = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
    } catch {
      body = undefined;
    }
    const what = writeFor(path, typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {});
    if (!what) return json({ ok: false, error: "Unsupported request." });
    let done: Written | null;
    try {
      done = (await within(WRITE_MS, async () => ops[what.method]!(operator, what.query))) as Written | null;
    } catch (err) {
      if (MISSING.test(why(err))) return json({ ok: false, error: "Skribb can't do this yet. Nothing changed." });
      return json({ ok: false, error: `Skribb didn't confirm, so it may or may not have changed: ${why(err)}` });
    }
    if (done?.outcome === "ok") return json({ ok: true, message: what.ok(done) });
    return json({ ok: false, error: whyNot(done) ?? (done?.outcome === "refused" ? what.refused : REFUSED[done?.outcome ?? ""] ?? "Skribb didn't confirm, so it may or may not have changed.") });
  };

  const onDemand = async (method: OnDemand, ask: Record<string, string | number>, missing: string): Promise<Response> => {
    try {
      return json(await within(opts.readMs ?? PAGE_MS, async () => ops[method]!(ask)));
    } catch (err) {
      return json({ ok: false, error: MISSING.test(why(err)) ? missing : why(err) });
    }
  };

  return {
    async fetch(input, init) {
      const url = new URL(typeof input === "string" ? input : input.url);
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "GET" && url.pathname === "/ops/snapshot") {
        const skip = new Set((url.searchParams.get("skip") ?? "").split(","));
        const names = REPORT_NAMES.filter((n) => !skip.has(n));
        const reads = await Promise.all(names.map(async (n) => [n, await read(n)] as const));
        return json({ generatedAt: new Date(now()).toISOString(), reports: Object.fromEntries(reads) });
      }
      if (method === "GET" && url.pathname === "/ops/customer") return onDemand("kunde", { q: (url.searchParams.get("q") ?? "").trim().slice(0, 320) }, "Skribb can't look up customers yet.");
      const box = method === "GET" && url.pathname === "/ops/mailbox" && BOXES.find((b) => b.id === url.searchParams.get("box"));
      if (box) return onDemand("postboks", { vis: box.vis }, "Skribb can't show its mailbox yet.");
      if (method === "GET" && url.pathname === "/ops/status") return onDemand("status", {}, "Skribb can't show its status page yet.");
      const hours = method === "GET" && url.pathname === "/ops/email" && EMAIL_WINDOWS.find((w) => String(w.hours) === url.searchParams.get("hours"));
      if (hours) return onDemand("epost", { hours: hours.hours }, "Skribb can't show its email figures yet.");
      const sample = method === "GET" && /^\/ops\/email\/samples(?:\/([a-zA-Z0-9_-]{1,64}))?$/.exec(url.pathname);
      if (sample) {
        const example = url.searchParams.get("example")?.slice(0, 64);
        return onDemand("eposter", sample[1] ? { id: sample[1], ...(example ? { eksempel: example } : {}) } : {}, "Skribb can't show its mails yet.");
      }
      const page = method === "GET" ? pageAsk(url) : undefined;
      if (page) return onDemand(page.method, page.ask, page.missing);
      if (method === "POST") return write(url.pathname, init);
      return json({ ok: false, error: "Not found." }, 404);
    },
  };
}
