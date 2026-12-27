/**
 * Skribb's Workers RPC `Ops` entrypoint as the HTTP `ServiceBinding` the client speaks:
 * `GET /ops/snapshot[?skip=a,b]` reads the reports, `POST /ops/accounts/:id/status` pauses or
 * resumes an account as the operator Access verified (never one from a form).
 */
import { currentActor } from "../../actor.ts";
import type { ServiceBinding } from "../hosted.ts";
import { REPORTS, REPORT_NAMES, type ReportName } from "./reports.ts";

type Written = { outcome?: string; detail?: string | null };
type Method = (...args: unknown[]) => Promise<unknown>;
export type SkribbRpc = Partial<Record<ReportName | "suspender" | "gjenopprett", Method>>;

const READ_MS = 7_000;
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
  refused: "Skribb found no such account. Nothing changed.",
  invalid: "Skribb didn't understand the request.",
};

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

  const setStatus = async (writerId: string, init?: RequestInit): Promise<Response> => {
    const operator = currentActor()?.email?.trim().toLowerCase();
    if (!operator) return json({ ok: false, error: "No signed-in operator." });
    let status: unknown;
    try {
      status = (JSON.parse(typeof init?.body === "string" ? init.body : "{}") as { status?: unknown }).status;
    } catch {
      status = undefined;
    }
    if (status !== "paused" && status !== "active") return json({ ok: false, error: "Unsupported status." });
    const method = status === "paused" ? "suspender" : "gjenopprett";
    let done: Written | null;
    try {
      done = (await within(WRITE_MS, async () => ops[method]!(operator, { writerId }))) as Written | null;
    } catch (err) {
      return json({ ok: false, error: `Skribb didn't confirm, so the account may or may not have changed: ${why(err)}` });
    }
    if (done?.outcome === "ok") return json({ ok: true, message: status === "paused" ? "Account paused." : "Account resumed." });
    return json({ ok: false, error: REFUSED[done?.outcome ?? ""] ?? "Skribb didn't confirm, so the account may or may not have changed." });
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
      const account = /^\/ops\/accounts\/([^/]+)\/status$/.exec(url.pathname);
      if (method === "POST" && account) return setStatus(decodeURIComponent(account[1]!), init);
      return json({ ok: false, error: "Not found." }, 404);
    },
  };
}
