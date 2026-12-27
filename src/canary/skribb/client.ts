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
import { SKRIBB_SETTINGS } from "./types.ts";

const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,63}$/;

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

  return {
    available: service.available,
    settings: (): ResolvedSettings => resolved,
    /** Every report, each with its own failure; `cached` stands in for the ones that failed or needn't be asked. */
    async fetchSnapshot(cached?: { data: SkribbSnapshot; fetchedAt: number }): Promise<ServiceEnvelope<SkribbSnapshot>> {
      const skip = stillFresh(cached?.data, now());
      const path = skip.length > 0 ? `/ops/snapshot?skip=${skip.join(",")}` : "/ops/snapshot";
      return service.getJson(path, (raw) => withKept(parseSnapshot(raw, now()), cached?.data, skip), cached);
    },
    async setAccountStatus(id: string, status: "active" | "paused"): Promise<ServiceEnvelope<Ack>> {
      if (!ID_RE.test(id)) return { state: "error", error: "Invalid Skribb record ID." };
      return service.postJson(`/ops/accounts/${encodeURIComponent(id)}/status`, { status }, validateAck);
    },
  };
}

export type SkribbClient = ReturnType<typeof createSkribbClient>;
