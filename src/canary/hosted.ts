/**
 * Hosted-only pack boundary for the canary (#691).
 *
 * Defines execution capability metadata (`hosted-only` | `local-only` | `any`),
 * declarative settings validation + secret redaction, and a typed service-binding
 * HTTP wrapper with explicit `ok` / `stale` / `offline` / `error` envelopes.
 */
import type { IconName } from "../ui/icons.ts";
import type { FieldValue } from "./blocks.ts";
import type { CanaryPack } from "./pack.ts";

export type ExecutionMode = "hosted-only" | "local-only" | "any";
export type RuntimeKind = "hosted" | "local";

export function isExecutionAllowed(
  execution: ExecutionMode | undefined,
  runtime: RuntimeKind,
): boolean {
  const mode = execution ?? "any";
  if (mode === "any") return true;
  return (mode === "hosted-only" && runtime === "hosted") || (mode === "local-only" && runtime === "local");
}

export type SettingField = {
  key: string;
  label: string;
  description?: string;
  required?: boolean;
  secret?: boolean;
  defaultValue?: string;
};

export type ResolvedSettings = {
  ok: boolean;
  values: Record<string, string>;
  redacted: Record<string, string>;
  missing: string[];
};

export function redactSecret(value: string | undefined): string {
  const clean = value?.trim() ?? "";
  if (!clean) return "(unset)";
  return clean.length >= 8 ? `••••${clean.slice(-4)}` : "••••";
}

export function resolvePackSettings(
  schema: readonly SettingField[],
  env: Record<string, string | undefined>,
): ResolvedSettings {
  const values: Record<string, string> = {};
  const redacted: Record<string, string> = {};
  const missing: string[] = [];

  for (const field of schema) {
    const raw = (env[field.key] ?? field.defaultValue ?? "").trim();
    if (!raw && field.required) missing.push(field.key);
    values[field.key] = raw;
    redacted[field.key] = field.secret ? redactSecret(raw) : (raw || "(unset)");
  }

  return { ok: missing.length === 0, values, redacted, missing };
}

export type ServiceBinding = {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
};

export type ServiceEnvelope<T> =
  | { state: "ok"; data: T; fetchedAt: number }
  | { state: "stale"; data: T; fetchedAt: number; error: string }
  | { state: "offline"; reason: string }
  | { state: "error"; error: string; status?: number };

export type ServiceClientOptions = {
  binding?: ServiceBinding;
  baseUrl?: string;
  timeoutMs?: number;
  headers?: Record<string, string>;
  now?: () => number;
};

const DEFAULT_BASE_URL = "https://service.internal";
const DEFAULT_TIMEOUT_MS = 8_000;

function safeServicePath(path: string): boolean {
  return path.startsWith("/") && !path.startsWith("//") && !/[\r\n]/.test(path);
}

export function createServiceClient(opts: ServiceClientOptions) {
  const baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const now = opts.now ?? Date.now;
  const baseHeaders = opts.headers ?? {};

  async function requestJson<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    validate?: (raw: unknown) => T,
    cached?: { data: T; fetchedAt: number },
  ): Promise<ServiceEnvelope<T>> {
    if (!opts.binding) {
      return cached
        ? { state: "stale", data: cached.data, fetchedAt: cached.fetchedAt, error: "Service binding is not configured." }
        : { state: "offline", reason: "Service binding is not configured." };
    }
    if (!safeServicePath(path)) {
      return { state: "error", error: "Invalid service path." };
    }

    const headers: Record<string, string> = { accept: "application/json", ...baseHeaders };
    if (body !== undefined) headers["content-type"] = "application/json";

    const fail = (error: string, status?: number): ServiceEnvelope<T> =>
      cached
        ? { state: "stale", data: cached.data, fetchedAt: cached.fetchedAt, error }
        : { state: "error", error, ...(status !== undefined ? { status } : {}) };

    try {
      const res = await opts.binding.fetch(`${baseUrl}${path}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return fail(`Service returned HTTP ${res.status}.`, res.status);
      const raw: unknown = await res.json();
      const data = validate ? validate(raw) : (raw as T);
      return { state: "ok", data, fetchedAt: now() };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Service request failed.";
      return fail(msg.slice(0, 200));
    }
  }

  return {
    available: Boolean(opts.binding),
    getJson<T>(
      path: string,
      validate?: (raw: unknown) => T,
      cached?: { data: T; fetchedAt: number },
    ): Promise<ServiceEnvelope<T>> {
      return requestJson("GET", path, undefined, validate, cached);
    },
    postJson<T>(path: string, body: unknown, validate?: (raw: unknown) => T): Promise<ServiceEnvelope<T>> {
      return requestJson("POST", path, body, validate);
    },
  };
}

export function settingsFields(
  schema: readonly SettingField[],
  env?: Record<string, string | undefined>,
): FieldValue[] {
  if (!schema.length) return [];
  const resolved = resolvePackSettings(schema, env ?? {});
  return schema.map((f) => ({
    label: f.label,
    value: resolved.redacted[f.key] ?? "(unset)",
    tone: resolved.missing.includes(f.key) ? "warn" : "neutral",
    mono: true,
  }));
}

export function hostedOnlyPack(meta: {
  id: string;
  name: string;
  icon: IconName;
  about: string;
  shortcut?: string;
  reason?: string;
  settings?: readonly SettingField[];
  env?: Record<string, string | undefined>;
}): CanaryPack {
  const fields: FieldValue[] = [
    { label: "Execution", value: "hosted-only", tone: "warn", mono: true },
    { label: "Status", value: meta.reason ?? "Available only on the hosted Worker with service bindings." },
    ...settingsFields(meta.settings ?? [], meta.env),
  ];
  return {
    id: meta.id,
    name: meta.name,
    icon: meta.icon,
    about: meta.about,
    execution: "hosted-only",
    ...(meta.shortcut ? { shortcut: meta.shortcut } : {}),
    summary: "Hosted only",
    entries: [],
    page: {
      blocks: [{ kind: "properties", title: "Runtime requirement", fields }],
    },
  };
}
