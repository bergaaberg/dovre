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
import { SKRIBB_SETTINGS, type SkribbSnapshot } from "./types.ts";

const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,63}$/;

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asSeries(v: unknown): { labels: string[]; values: number[] } {
  if (!isObj(v) || !Array.isArray(v.labels) || !Array.isArray(v.values)) {
    return { labels: [], values: [] };
  }
  const labels = v.labels.filter((x): x is string => typeof x === "string").slice(0, 60);
  const values = v.values.filter((x): x is number => typeof x === "number" && Number.isFinite(x)).slice(0, labels.length);
  return { labels: labels.slice(0, values.length), values };
}

function validateSnapshot(raw: unknown): SkribbSnapshot {
  if (!isObj(raw)) throw new Error("Invalid Skribb snapshot payload.");
  if (typeof raw.generatedAt !== "string") throw new Error("Missing generatedAt in Skribb snapshot.");
  const signups = isObj(raw.signups) ? raw.signups : {};
  const labels = Array.isArray(signups.labels)
    ? signups.labels.filter((x): x is string => typeof x === "string").slice(0, 60)
    : [];
  const nums = (arr: unknown) =>
    Array.isArray(arr)
      ? arr.filter((x): x is number => typeof x === "number" && Number.isFinite(x)).slice(0, labels.length)
      : [];

  return {
    generatedAt: raw.generatedAt,
    requests24h: typeof raw.requests24h === "number" && Number.isFinite(raw.requests24h) ? raw.requests24h : 0,
    errorRatePct: typeof raw.errorRatePct === "number" && Number.isFinite(raw.errorRatePct) ? raw.errorRatePct : 0,
    checksFailing: typeof raw.checksFailing === "number" && Number.isFinite(raw.checksFailing) ? raw.checksFailing : 0,
    checksTotal: typeof raw.checksTotal === "number" && Number.isFinite(raw.checksTotal) ? raw.checksTotal : 0,
    mrrNok: typeof raw.mrrNok === "number" && Number.isFinite(raw.mrrNok) ? raw.mrrNok : 0,
    mrrDeltaPct: typeof raw.mrrDeltaPct === "number" && Number.isFinite(raw.mrrDeltaPct) ? raw.mrrDeltaPct : 0,
    startups: Array.isArray(raw.startups) ? (raw.startups as SkribbSnapshot["startups"]) : [],
    jobs: Array.isArray(raw.jobs) ? (raw.jobs as SkribbSnapshot["jobs"]) : [],
    accounts: Array.isArray(raw.accounts) ? (raw.accounts as SkribbSnapshot["accounts"]) : [],
    requestTrend: asSeries(raw.requestTrend),
    revenueMonths: asSeries(raw.revenueMonths),
    signups: {
      labels,
      activeWriters: nums(signups.activeWriters),
      domainOnly: nums(signups.domainOnly),
      trials: nums(signups.trials),
    },
  };
}

function validateAck(raw: unknown): { ok: true; message?: string } {
  if (!isObj(raw) || raw.ok === false) {
    throw new Error(isObj(raw) && typeof raw.error === "string" ? raw.error : "Skribb rejected the request.");
  }
  return { ok: true, ...(typeof raw.message === "string" ? { message: raw.message } : {}) };
}

export type SkribbClientOptions = {
  binding?: ServiceBinding;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  now?: () => number;
};

export function createSkribbClient(opts: SkribbClientOptions) {
  const resolved = resolvePackSettings(SKRIBB_SETTINGS, opts.env ?? {});
  const secret = resolved.values.SKRIBB_OPS_SECRET;
  const service = createServiceClient({
    binding: opts.binding,
    timeoutMs: opts.timeoutMs,
    now: opts.now,
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
  });

  const guardId = (id: string): ServiceEnvelope<{ ok: true; message?: string }> | null =>
    ID_RE.test(id) ? null : { state: "error", error: "Invalid Skribb record ID." };

  return {
    available: service.available,
    settings: (): ResolvedSettings => resolved,
    fetchSnapshot(cached?: { data: SkribbSnapshot; fetchedAt: number }): Promise<ServiceEnvelope<SkribbSnapshot>> {
      return service.getJson("/ops/snapshot", validateSnapshot, cached);
    },
    retryStartup(id: string): Promise<ServiceEnvelope<{ ok: true; message?: string }>> {
      return guardId(id)
        ? Promise.resolve(guardId(id)!)
        : service.postJson(`/ops/startups/${encodeURIComponent(id)}/retry`, { id }, validateAck);
    },
    toggleAccount(
      id: string,
      nextStatus: "active" | "paused",
      reason?: string,
    ): Promise<ServiceEnvelope<{ ok: true; message?: string }>> {
      return guardId(id)
        ? Promise.resolve(guardId(id)!)
        : service.postJson(
            `/ops/accounts/${encodeURIComponent(id)}/status`,
            { status: nextStatus, ...(reason ? { reason } : {}) },
            validateAck,
          );
    },
    resendInvite(id: string): Promise<ServiceEnvelope<{ ok: true; message?: string }>> {
      return guardId(id)
        ? Promise.resolve(guardId(id)!)
        : service.postJson(`/ops/accounts/${encodeURIComponent(id)}/invite`, { id }, validateAck);
    },
  };
}

export type SkribbClient = ReturnType<typeof createSkribbClient>;
