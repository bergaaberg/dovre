/** What another Worker may do over RPC (`../signals-entrypoint.ts`): raise a signal, and clear its own. */
import type { D1 } from "../../db.ts";
import { sendPush, vapidOf } from "../../push.ts";
import { sanitizeOpsText } from "../text.ts";
import { tell } from "./evaluate.ts";
import { createSignalsStore } from "./store.ts";

export type Report = { source: string; app?: string; tone?: string; title: string; href?: string | null; dedupeKey: string };
type Env = Readonly<Record<string, unknown>>;
type Opts = { now?: () => number; fetchFn?: typeof fetch };

function required(value: unknown, max: number, what: string): string {
  const text = typeof value === "string" ? sanitizeOpsText(value, max, "") : "";
  if (!text) throw new Error(`Signals: ${what} is required.`);
  return text;
}

function storeOf(env: Env, now: () => number) {
  if (!env.DB) throw new Error("Signals: this Dovre has no DB binding.");
  return { db: env.DB as D1, store: createSignalsStore(env.DB as D1, now) };
}

const httpsOnly = (href: unknown): string => {
  try {
    const url = new URL(String(href));
    return url.protocol === "https:" ? sanitizeOpsText(url.href, 300, "") : "";
  } catch {
    return "";
  }
};

export async function raiseReport(env: Env, input: Report, opts: Opts = {}): Promise<{ id: number }> {
  const now = opts.now ?? Date.now;
  const source = required(input?.source, 40, "source");
  const title = required(input.title, 200, "title");
  const key = required(input.dedupeKey, 120, "dedupeKey");
  const { db, store } = storeOf(env, now);
  const app = sanitizeOpsText(input.app, 40, "");
  const s = await store.raise({
    origin: "report",
    source,
    sourceName: app && app !== source ? `${app} · ${source}` : source,
    key,
    tone: input.tone === "bad" ? "bad" : "warn",
    title,
    note: "",
    command: "",
    link: httpsOnly(input.href),
  });
  const vapid = vapidOf(env as Record<string, string>);
  await tell(store, s, (payload) => sendPush({ db, vapid, fetchFn: opts.fetchFn }, payload, { now: now() }), now(), typeof env.TZ_NAME === "string" && env.TZ_NAME ? env.TZ_NAME : "UTC").catch((err) =>
    console.error("Signals couldn't push a report:", err),
  );
  return { id: s.id };
}

export async function resolveReport(env: Env, dedupeKey: string, opts: Opts = {}): Promise<boolean> {
  return storeOf(env, opts.now ?? Date.now).store.resolveReport(required(dedupeKey, 120, "dedupeKey"));
}
