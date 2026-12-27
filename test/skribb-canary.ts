/** The hosted canary over the made-up Skribb, for the tests that open its pages and press its buttons. */
import assert from "node:assert/strict";
import { createCanary } from "../src/canary/app.ts";
import { hostedAccessAuth } from "../src/canary/auth.ts";
import { createCanaryHost } from "../src/canary/host.ts";
import type { View } from "../src/canary/pack.ts";
import { adaptSkribbRpc, createSkribbActionHandler, createSkribbClient, parseSnapshot, skribbCanaryPack } from "../src/canary/skribb.ts";
import { openDb } from "../src/db.ts";
import { at, epost, eposter, kunde, NOW, postboks, reports, statusPage } from "./skribb-ops.ts";
import { autocontentMedia, ki, puls, synlighet } from "./skribb-pages.ts";

/** The pages read whole when they're opened, by the method Skribb answers them with. */
const PAGES: Record<"puls" | "synlighet" | "ki" | "autocontentMedia", (q: never) => unknown> = { puls, synlighet, ki, autocontentMedia };
const ORIGIN = "https://dovre.example.com";

/** A hosted canary whose Skribb answers as told, records every write, and is signed in to as Alice. */
export async function canary(answer: (q: string) => unknown = kunde, box: (vis: string) => unknown = postboks, status: () => unknown = statusPage, email: (hours: number) => unknown = epost, pages: Partial<typeof PAGES> = {}) {
  const db = openDb({ path: ":memory:" });
  const writes: unknown[][] = [];
  const asked: string[] = [];
  const outcome: { value: Record<string, unknown> } = { value: { outcome: "ok" } };
  const write = (method: string) => async (...args: unknown[]) => { writes.push([method, ...args]); return outcome.value; };
  const ops = {
    helse: async () => reports().helse,
    kunde: async ({ q }: { q: string }) => { asked.push(q); return answer(q); },
    status: async () => status(),
    epost: async ({ hours }: { hours: number }) => email(hours),
    eposter: async (q: { id?: string; eksempel?: string }) => { asked.push(JSON.stringify(q)); return eposter(q); },
    ...Object.fromEntries(Object.entries({ ...PAGES, ...pages }).map(([m, reply]) => [m, async (q: never) => { asked.push(JSON.stringify([m, q])); return reply(q); }])),
    postboks: async ({ vis }: { vis: string }) => box(vis),
    ...Object.fromEntries(["suspender", "gjenopprett", "gjenopprettKonto", "pakke", "opphevSperre", "postboksLes", "arkiver", "svar", "rapport", "innvilgAdresse", "avslaAdresse", "nyHendelse", "oppdaterHendelse", "losHendelse", "gjenapneHendelse", "slettHendelse", "mediaStatus"].map((m) => [m, write(m)])),
  };
  const client = createSkribbClient({ binding: adaptSkribbRpc(ops, { now: () => NOW, readMs: 50 }), now: () => NOW });
  const data = parseSnapshot({ generatedAt: at(0), reports: Object.fromEntries(Object.entries(reports()).map(([k, v]) => [k, { data: v }])) }, NOW);
  const host = await createCanaryHost({
    repos: ["owner/skribb"], owners: "owner", now: () => NOW,
    extraPacks: () => [skribbCanaryPack({ runtime: "hosted", envelope: { state: "ok", data, fetchedAt: NOW }, now: NOW, readCustomer: client.fetchCustomer, readMailbox: client.fetchMailbox, readStatus: client.fetchStatus, readEmail: { email: client.fetchEmail, samples: client.fetchSamples, sample: client.fetchSample }, readPages: { live: client.fetchLive, visibility: client.fetchVisibility, ai: client.fetchAi, briefs: client.fetchBriefs } })],
  });
  const app = createCanary((_, q) => q, hostedAccessAuth(async () => ({ email: "alice@example.com" })), host.current(), undefined, { db: db.DB, handle: createSkribbActionHandler(client) }, host);
  const view = async (command: string) => (await (await app.request(`${ORIGIN}/api/view?q=${encodeURIComponent(command)}`)).json()) as View;
  return {
    app, host, writes, asked, outcome, db, view,
    page: async (command: string, from?: string) => (await app.request(`${ORIGIN}/?${new URLSearchParams({ q: command, ...(from ? { from } : {}) })}`)).text(),
    /** Presses an action as its page shows it, with `over` changing what's posted. */
    press: async (command: string, id: string, over: Record<string, string> = {}) => {
      const a = (await view(command)).actions?.find((x) => x.id === id);
      const res = await app.request(`${ORIGIN}/act`, {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ command, actionId: id, op: a?.op ?? "", version: a?.version ?? "", ...over }),
      });
      const to = new URL(res.headers.get("location") ?? "/", ORIGIN).searchParams;
      return { ok: to.get("act") === "ok", message: to.get("msg") ?? "", command: to.get("q") ?? "" };
    },
  };
}

export const rows = (view: View, title: string) => {
  const t = view.blocks?.find((b) => b.kind === "table" && b.title === title);
  assert.ok(t?.kind === "table", `No table ${title}`);
  return t.rows.map((r) => t.columns.map((c) => r.cells[c.key]));
};
export const facts = (view: View) => Object.fromEntries((view.blocks ?? []).flatMap((b) => (b.kind === "properties" ? b.fields.map((f) => [f.label, f.value]) : [])));
export const actions = (view: View) => view.actions?.map((a) => a.label) ?? [];

/** A record with markup, script and an unsafe link in every text that isn't an ID or a time. */
export function poison(v: unknown, key = ""): unknown {
  if (Array.isArray(v)) return v.map((x) => poison(x, key));
  if (typeof v === "object" && v !== null) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, poison(x, k)]));
  return typeof v === "string" && !/At$|^(id|at|vis|status|purgeAfter)$/.test(key) ? `${v} <script>alert(1)</script>"><img src=x onerror=alert(1)> javascript:alert(1)` : v;
}
