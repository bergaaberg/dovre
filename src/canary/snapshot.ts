/**
 * Refreshable workspace snapshot provider for local canary data sources (#640).
 *
 * Manages independent background refreshes per source (Git metadata, Rex sessions,
 * optional GitHub data), coalesces overlapping requests, discards superseded or
 * post-stop results, isolates failures so one broken source never wipes another,
 * and publishes change notifications through core's Hub (`src/live.ts`).
 */
import { createHash } from "node:crypto";
import { createHub, type Hub } from "../live.ts";

export type SourceState = "idle" | "ok" | "empty" | "stale" | "offline" | "error";

/** 2C hybrid multi-repo scope: portfolio repos plus one selectable active checkout. */
export type WorkspaceScope = {
  repos: string[];
  activeRepo: string;
  activeCwd?: string;
};

export type SourceStatus<T = unknown> = {
  id: string;
  label: string;
  state: SourceState;
  data: T | null;
  updatedAt: number | null;
  lastAttemptAt: number | null;
  error: string | null;
  generation: number;
};

export type SnapshotSource<T = unknown> = {
  id: string;
  label: string;
  enabled?: boolean;
  intervalMs?: number;
  staleMs?: number;
  load: () => Promise<T>;
  isEmpty?: (data: T) => boolean;
};

export type SnapshotStore<TView> = {
  scope: WorkspaceScope;
  hub: Hub;
  current(): TView;
  statuses(): Record<string, SourceStatus>;
  invalidate(id: string): void;
  seed<T>(id: string, data: T): void;
  refresh(id?: string): Promise<void>;
  start(): void;
  stop(): void;
};

type InternalSource = {
  spec: SnapshotSource<unknown>;
  data: unknown | null;
  hasData: boolean;
  updatedAt: number | null;
  lastAttemptAt: number | null;
  error: string | null;
  generation: number;
  /** The newest read, seed or invalidation that counted: anything older is dropped. */
  settled: number;
  inFlight: Promise<void> | null;
  queued: PromiseWithResolvers<void> | null;
  timer: ReturnType<typeof setInterval> | null;
};

const DEFAULT_STALE_MS = 120_000;

function messageOf(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return String(err || "Source unavailable");
}

// "3m ago", "12 min ago", "just now": they move on their own, so they aren't a change.
const RELATIVE_AGE = /\b(?:just now|\d+ ?(?:min|[mhd]) ago)\b/g;

export function defaultSignature(view: unknown, statuses: Record<string, SourceStatus>): string {
  const hash = createHash("sha1");
  const statusSummary = Object.values(statuses).map((s) => ({
    id: s.id,
    state: s.state,
    error: s.error,
  }));
  // A workspace is a Map with additional own properties. Preserve both.
  hash.update(JSON.stringify({ statuses: statusSummary, view }, (_, value) => {
    if (typeof value === "string") return value.replace(RELATIVE_AGE, "ago");
    return value instanceof Map ? { properties: { ...value }, entries: [...value] } : value;
  }));
  return hash.digest("base64url");
}

export function createSnapshotStore<TView>(opts: {
  scope: WorkspaceScope;
  sources: readonly SnapshotSource<unknown>[];
  build: (statuses: Record<string, SourceStatus>, scope: WorkspaceScope) => TView;
  signature?: (view: TView, statuses: Record<string, SourceStatus>) => string;
  hub?: Hub;
  now?: () => number;
  defaultStaleMs?: number;
  /**
   * False makes every refresh read for itself instead of waiting for another's. A Worker needs that: a read
   * whose request has ended never settles, so whoever waited on it would hang.
   */
  shareReads?: boolean;
}): SnapshotStore<TView> {
  const now = opts.now ?? Date.now;
  const hub = opts.hub ?? createHub(now);
  const scope: WorkspaceScope = {
    repos: [...opts.scope.repos],
    activeRepo: opts.scope.activeRepo,
    ...(opts.scope.activeCwd !== undefined ? { activeCwd: opts.scope.activeCwd } : {}),
  };
  const defaultStaleMs = opts.defaultStaleMs ?? DEFAULT_STALE_MS;
  const sigFn = opts.signature ?? defaultSignature;

  const entries = new Map<string, InternalSource>();
  for (const spec of opts.sources) {
    if (entries.has(spec.id)) throw new Error(`Duplicate snapshot source id "${spec.id}"`);
    entries.set(spec.id, {
      spec,
      data: null,
      hasData: false,
      updatedAt: null,
      lastAttemptAt: null,
      error: null,
      generation: 0,
      settled: 0,
      inFlight: null,
      queued: null,
      timer: null,
    });
  }

  let stopped = false;
  let cachedView: TView | undefined;
  let lastSig = "";

  function evaluateState(entry: InternalSource, at: number): SourceState {
    if (entry.spec.enabled === false) return "offline";
    if (!entry.hasData) return entry.error ? "error" : "idle";
    const staleMs = entry.spec.staleMs ?? defaultStaleMs;
    if (entry.error) return "stale";
    if (entry.updatedAt !== null && staleMs > 0 && at - entry.updatedAt > staleMs) return "stale";
    if (entry.spec.isEmpty?.(entry.data)) return "empty";
    return "ok";
  }

  function snapshotStatuses(): Record<string, SourceStatus> {
    const at = now();
    const out: Record<string, SourceStatus> = {};
    for (const [id, entry] of entries) {
      out[id] = {
        id,
        label: entry.spec.label,
        state: evaluateState(entry, at),
        data: entry.hasData ? entry.data : null,
        updatedAt: entry.updatedAt,
        lastAttemptAt: entry.lastAttemptAt,
        error: entry.error,
        generation: entry.generation,
      };
    }
    return out;
  }

  function rebuildAndPublish(changedSource?: string): void {
    const statuses = snapshotStatuses();
    let nextSig: string;
    try {
      const nextView = opts.build(statuses, scope);
      nextSig = sigFn(nextView, statuses);
      cachedView = nextView;
    } catch (err) {
      // A projection failure is independent of the source read. Keep the last
      // complete view on background refresh, and retry on the next rebuild.
      if (!lastSig) throw err;
      console.error("Workspace rebuild failed. Keeping the previous snapshot:", err);
      return;
    }
    if (nextSig !== lastSig) {
      lastSig = nextSig;
      if (!stopped) {
        const topics = changedSource ? ["canary", `canary:${changedSource}`] : ["canary"];
        hub.publish(topics);
      }
    }
  }

  function runOne(entry: InternalSource): Promise<void> {
    if (stopped || entry.spec.enabled === false) return Promise.resolve();
    if (entry.inFlight) {
      // Callers arriving during this read all need the next read's result.
      entry.queued ??= Promise.withResolvers<void>();
      return entry.queued.promise;
    }
    const gen = ++entry.generation;
    entry.lastAttemptAt = now();
    const read = async () => {
      try {
        const data = await entry.spec.load();
        if (stopped || gen < entry.settled) return;
        entry.settled = gen;
        entry.data = data;
        entry.hasData = true;
        entry.updatedAt = now();
        entry.error = null;
        rebuildAndPublish(entry.spec.id);
      } catch (err) {
        if (stopped || gen < entry.settled) return;
        entry.settled = gen;
        entry.error = messageOf(err);
        rebuildAndPublish(entry.spec.id);
      }
    };
    if (opts.shareReads === false) return read();
    const work = read().finally(() => {
      entry.inFlight = null;
      const queued = entry.queued;
      entry.queued = null;
      if (queued) queued.resolve(runOne(entry));
    });
    entry.inFlight = work;
    return work;
  }

  // Build initial state immediately so `current()` always returns a valid view.
  rebuildAndPublish();

  return {
    scope,
    hub,
    current(): TView {
      return cachedView!;
    },
    statuses: snapshotStatuses,
    invalidate(id: string): void {
      const entry = entries.get(id);
      if (!entry) throw new Error(`Unknown snapshot source "${id}"`);
      if (stopped) return;
      // A new scope cannot reuse stale data or accept the previous scope's read.
      entry.settled = ++entry.generation;
      entry.hasData = false;
      entry.data = entry.updatedAt = entry.lastAttemptAt = entry.error = null;
      rebuildAndPublish(id);
    },
    seed<T>(id: string, data: T): void {
      const entry = entries.get(id);
      if (!entry) throw new Error(`Unknown snapshot source "${id}"`);
      if (stopped || entry.spec.enabled === false) return;
      entry.settled = ++entry.generation;
      entry.data = data;
      entry.hasData = true;
      entry.updatedAt = now();
      entry.error = null;
      rebuildAndPublish(id);
    },
    async refresh(id?: string): Promise<void> {
      if (stopped) return;
      if (id !== undefined) {
        const entry = entries.get(id);
        if (!entry) throw new Error(`Unknown snapshot source "${id}"`);
        await runOne(entry);
        return;
      }
      await Promise.all([...entries.values()].map((e) => runOne(e)));
    },
    start(): void {
      if (stopped) return;
      for (const entry of entries.values()) {
        if (entry.timer || entry.spec.enabled === false) continue;
        const interval = entry.spec.intervalMs ?? 0;
        if (interval > 0) {
          entry.timer = setInterval(() => void runOne(entry), interval);
          entry.timer.unref?.();
        }
      }
    },
    stop(): void {
      stopped = true;
      for (const entry of entries.values()) {
        if (entry.timer) {
          clearInterval(entry.timer);
          entry.timer = null;
        }
        entry.queued?.resolve();
        entry.queued = null;
      }
    },
  };
}
