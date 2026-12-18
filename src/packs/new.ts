/**
 * `pnpm packs new <id> [--into <instance folder>]`: a new pack in an instance repo, in the one shape
 * every pack has (README "A pack's shape"):
 *
 *   packs/<id>/index.ts  the manifest and its hooks, nothing else
 *   packs/<id>/data.ts   what it reads from its app, into memory (no HTML)
 *   packs/<id>/view.ts   its pages and cards (html`` only, every link through safeUrl)
 *   packs/<id>/test/<id>.test.ts  its tests, a hostile-input case among them (they live with the pack)
 *
 * and, once per instance, test/imports.test.ts: packs import core only as dovre/pack.ts (#473).
 *
 * Never overwrites a file. The instance's packs.ts gets the pack added by hand (the line to add is printed).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { addPack, listAvailablePacks, resolvePacksRepo } from "./cli.ts";
import { PACK_API } from "./types.ts";
import { describe, fetchTags, outdated, trackPack, updatePack } from "./update.ts";

const ID = /^[a-z][a-z0-9-]{0,31}$/;

const camel = (id: string) => id.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const title = (id: string) => id.split("-").filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
const envKey = (id: string) => id.toUpperCase().replace(/[^A-Z0-9]+/g, "_");

export type ScaffoldOptions = {
  /** Generate an AppOps-connected pack (needs, bino, lookups/MCP, orient, topo/app-status slot, dual-transport RPC + HTTP). */
  app?: boolean;
};

/** The files a new pack starts with, by path under the instance folder. */
export function scaffold(id: string, named?: string, opts: ScaffoldOptions = {}): Record<string, string> {
  if (!ID.test(id)) throw new Error(`"${id}" isn't a pack id: lowercase letters, digits and dashes, starting with a letter`);
  const name = named ?? title(id);
  const c = camel(id);
  const n = JSON.stringify(name);
  if (opts.app) return appScaffold(id, name, c, n);
  return {
    [`packs/${id}/index.ts`]: `/**
 * ${name}: what this app is, in a line. Its page is /${id}; Today gets a card once it has read something.
 */
import type { Pack } from "dovre/pack.ts";
import { type Kept, read } from "./data.ts";
import { ${c}Card, ${c}Page } from "./view.ts";

let kept: Kept | undefined;

export const ${c}Pack: Pack = {
  manifest: {
    // The oldest core API it works with (docs/ARCHITECTURE.md lists each minor) and its own release.
    api: "${PACK_API}",
    version: "0.1.0",
    id: ${JSON.stringify(id)},
    name: ${n},
    description: "What it shows, in a sentence.",
    domain: "personal",
    execution: "any",
    settings: [],
    everyMs: 5 * 60_000,
  },
  async refresh(ctx) {
    kept = await read(ctx);
    ctx.publish([${JSON.stringify(id)}]);
  },
  nav: () => [{ href: "/${id}", title: ${n}, icon: "layers", group: "Ops" }],
  pages: () => [{ title: ${n}, href: "/${id}", icon: "▦", about: "What it shows", also: [] }],
  routes(app, ctx) {
    app.get("/${id}", (c) => ctx.page(c, { title: ${n}, body: ${c}Page(kept) }));
  },
  today: () => (kept ? [{ id: "now", render: ${c}Card(kept) }] : []),
};
`,
    [`packs/${id}/data.ts`]: `/** What ${name} says, read into memory by refresh(); pages and cards only ever read this. */
import type { PackContext } from "dovre/pack.ts";

export type Kept = { at: number; items: { title: string; href?: string }[] };

export async function read(ctx: PackContext, now = Date.now()): Promise<Kept> {
  void ctx; // ctx.env for its settings, ctx.bindings hosted.
  return { at: now, items: [] };
}
`,
    [`packs/${id}/view.ts`]: `/** ${name}'s page and Today card. Text goes in through html\`\`, which escapes it; links through safeUrl. */
import { Card, Empty, html, Item, List, PageHeader, Panel, safeUrl } from "dovre/pack.ts";
import type { Kept } from "./data.ts";

const items = (k: Kept) => List(k.items.map((i) => Item({ href: i.href ? safeUrl(i.href) : undefined, title: i.title })));

export function ${c}Page(k: Kept | undefined) {
  return html\`\${PageHeader({ title: ${n} })}
<div data-live id="${id}">
\${Panel({ flush: true, children: k?.items.length ? items(k) : Empty({ title: k ? "Nothing yet" : "Not read yet" }) })}
</div>\`;
}

export const ${c}Card = (k: Kept) => Card({ id: "${id}-now", title: ${n}, children: k.items.length ? items(k) : html\`<p class="t2">Nothing yet</p>\` });
`,
    [`packs/${id}/test/${id}.test.ts`]: `/** ${name}: its page from what it read, and hostile text inert. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { assertApi, assertFragment, assertScoped, testContext } from "dovre/pack-testing.ts";
import { ${c}Pack } from "../index.ts";
import { ${c}Page } from "../view.ts";

const H = \`<script>alert(1)</script><img src=x onerror=alert(1)>\`;

test("${id}: a manifest the core takes, an api no older than what it uses, and styles only for its own markup", () => {
  assert.equal(${c}Pack.manifest.id, ${JSON.stringify(id)});
  assertApi(${c}Pack, join(import.meta.dirname, ".."));
  assertScoped(${c}Pack);
});

test("${id}: the page draws what it read; hostile text stays text, a javascript: link goes nowhere", async () => {
  const out = String(await ${c}Page({ at: 0, items: [{ title: H, href: "javascript:alert(1)" }] }));
  assert.ok(!out.includes("<script>") && !out.includes("<img"), "markup got through");
  assert.ok(!out.includes('href="javascript:'), "a javascript: link got through");
  assertFragment("page", out);
  assert.match(String(await ${c}Page(undefined)), /Not read yet/);
});

test("${id}: a refresh reads, then tells its pages", async () => {
  const topics: string[] = [];
  await ${c}Pack.refresh!(testContext({ publish: (t) => void topics.push(...t) }));
  assert.deepEqual(topics, [${JSON.stringify(id)}]);
});
`,
  };
}

/** AppOps-connected starter pack (`pnpm packs new <id> --app`). */
function appScaffold(id: string, name: string, c: string, n: string): Record<string, string> {
  const b = envKey(id);
  return {
    [`packs/${id}/index.ts`]: `/**
 * ${name}: AppOps-connected pack (dual transport: Cloudflare service binding \`${b}\` hosted,
 * \`${b}_URL\` HTTP fallback locally). Serves /${id}, feeds Today, needs, dovre_map (\`bino\`),
 * \`orient\`, lookups/MCP tools, and Topo's App Dossier (\`topo/app-status\`).
 */
import type { LookupKind, Pack, PackContext, PackNeed, PackOrient, PackTool } from "dovre/pack.ts";
import { type Kept, lookupApp, readAppOps } from "./data.ts";
import { ${c}Card, ${c}DossierSlot, ${c}Page } from "./view.ts";

const matchesRepo = (repo: string) => {
  const short = repo.replace(/^.*\\//, "").toLowerCase();
  return short === ${JSON.stringify(id)} || short === ${JSON.stringify(name.toLowerCase())};
};

const statusLines = (k: Kept | undefined): string[] => {
  if (!k) return [${n} + ": not read yet."];
  if (k.state === "not-configured") return [${n} + ": AppOps binding ${b} / ${b}_URL not configured."];
  if (k.state === "error") return [${n} + ": error reading AppOps — " + k.error];
  const out = [${n} + " (" + k.health.tone + "): " + (k.health.summary || "ok")];
  for (const m of k.ops.metrics.slice(0, 6)) out.push("  " + m.label + ": " + m.value);
  for (const a of k.ops.alerts.slice(0, 5)) out.push("  [" + a.tone + "] " + a.title);
  return out;
};

const binoLine = (k: Kept | undefined): string => {
  if (!k || k.state !== "ok") return "";
  const metrics = k.ops.metrics.slice(0, 3).map((m) => m.label + " " + m.value).join(", ");
  const alerts = k.ops.alerts.length ? "; " + k.ops.alerts.length + " alert(s)" : "";
  return ${n} + " (" + k.health.tone + ")" + (metrics ? ": " + metrics : k.health.summary ? ": " + k.health.summary : "") + alerts;
};

export function create${c[0]!.toUpperCase() + c.slice(1)}Pack(opts: { fetchFn?: typeof fetch } = {}): Pack {
  let state: Kept | undefined;
  let lastCtx: PackContext | undefined;

  const refresh = async (ctx: PackContext) => {
    lastCtx = ctx;
    state = await readAppOps(ctx, { fetchFn: opts.fetchFn });
    ctx.publish([${JSON.stringify(id)}]);
  };

  return {
    manifest: {
      api: "${PACK_API}",
      version: "0.1.0",
      id: ${JSON.stringify(id)},
      name: ${n},
      description: "Live health, metrics, and alerts for ${name} via AppOps (service binding or HTTP).",
      domain: "personal",
      execution: "any",
      bindings: [${JSON.stringify(b)}],
      uses: ["topo"],
      settings: [
        { key: "${b}_URL", label: "Local AppOps HTTP base URL (fallback when ${b} binding is absent)" },
        { key: "${b}_TOKEN", label: "Optional Bearer token for local AppOps HTTP endpoint", secret: true },
      ],
      everyMs: 5 * 60_000,
    },
    init(ctx) {
      lastCtx = ctx;
    },
    refresh,
    nav: () => [{ href: "/${id}", title: ${n}, icon: "layers", group: "Ops" }],
    pages: () => [{ title: ${n}, href: "/${id}", icon: "▦", about: "Live status and ops for ${name}", also: [] }],
    routes(app, ctx) {
      app.get("/${id}", (c) => ctx.page(c, { title: ${n}, body: ${c}Page(state) }));
    },
    today: () => (state ? [{ id: "now", render: ${c}Card(state) }] : []),
    needs(): PackNeed[] {
      if (!state || state.state !== "ok") return [];
      const out: PackNeed[] = [];
      if (state.health.tone === "bad" || state.health.tone === "warn") {
        out.push({
          key: "${id}-health-" + state.health.tone,
          title: ${n} + ": " + (state.health.summary || "degraded health"),
          href: "/${id}",
          tone: state.health.tone,
          rank: state.health.tone === "bad" ? 1 : 2,
          at: state.at,
          label: ${n},
        });
      }
      for (const a of state.ops.alerts.slice(0, 5)) {
        out.push({
          key: "${id}-alert-" + a.id,
          title: (${n} + ": " + a.title).slice(0, 200),
          href: a.href || "/${id}",
          tone: a.tone,
          rank: a.tone === "bad" ? 1 : 2,
          at: state.at,
          label: ${n},
        });
      }
      return out;
    },
    bino: () => binoLine(state),
    orient: (): PackOrient => ({
      brief: (repo) => (matchesRepo(repo) ? statusLines(state).join("\\n") : undefined),
      next: ({ repo }) => (repo && matchesRepo(repo) && state?.state === "ok" ? state.ops.alerts.map((a) => "[" + a.tone + "] " + a.title) : []),
    }),
    lookups: (ctx): LookupKind[] => [
      {
        kind: "status",
        when: "Live health, key metrics, and open alerts for ${name} from AppOps.",
        fields: [],
        run: () => statusLines(state).join("\\n"),
      },
      {
        kind: "lookup",
        when: "Look up a record in ${name} via its optional AppOps.lookup(q) method.",
        fields: [{ name: "q", about: "Search term or id", required: true, max: 120 }],
        run: async (args) => {
          const res = await lookupApp(lastCtx ?? ctx, args.q ?? "", { fetchFn: opts.fetchFn });
          if (res.state === "not-supported") return "${name} AppOps does not expose lookup().";
          if (res.state === "error") return "Lookup failed: " + res.error;
          return res.items.length ? res.items.map((i) => i.title + (i.detail ? " — " + i.detail : "")).join("\\n") : "No matches.";
        },
      },
    ],
    tools: (ctx): PackTool[] => [
      {
        name: "status",
        readOnly: true,
        description: "Read-only AppOps health, key metrics, and active alerts for ${name}.",
        input: { type: "object", properties: {} },
        run: () => ({ text: statusLines(state).join("\\n") }),
      },
      {
        name: "lookup",
        readOnly: true,
        description: "Read-only lookup in ${name} via AppOps.lookup(q) when supported.",
        input: {
          type: "object",
          properties: { q: { type: "string", description: "Search term or id", maxLength: 120 } },
          required: ["q"],
        },
        run: async (args) => {
          const res = await lookupApp(lastCtx ?? ctx, typeof args.q === "string" ? args.q : "", { fetchFn: opts.fetchFn });
          if (res.state === "not-supported") return { text: "${name} AppOps does not expose lookup()." };
          if (res.state === "error") return { text: res.error, error: true };
          return { text: res.items.length ? res.items.map((i) => i.title + (i.detail ? " — " + i.detail : "")).join("\\n") : "No matches." };
        },
      },
    ],
    slots: () => ({
      "topo/app-status": (arg) => ${c}DossierSlot(state, arg as { repo?: string; full?: string; name?: string }),
    }),
  };
}

export const ${c}Pack: Pack = create${c[0]!.toUpperCase() + c.slice(1)}Pack();
`,
    [`packs/${id}/data.ts`]: `/**
 * Dual-transport AppOps client for ${name}:
 *   1. Hosted: Cloudflare service binding \`ctx.bindings.${b}\` RPC (\`health()\`, \`ops()\`, optional \`lookup(q)\`).
 *   2. Local:  HTTP fallback via \`${b}_URL\` (GET /health, /ops, /lookup?q=...) with optional \`${b}_TOKEN\`.
 *
 * Every response is sanitized and length-capped; errors and timeouts never throw into callers.
 */
import { type PackContext, type Tone, within } from "dovre/pack.ts";

export type AppHealth = { tone: Tone; summary: string; at: number };
export type AppMetric = { label: string; value: string };
export type AppAlert = { id: string; tone: Tone; title: string; href?: string };
export type AppOpsSnapshot = { metrics: AppMetric[]; alerts: AppAlert[]; at: number };
export type AppLookupItem = { title: string; detail?: string; href?: string };

export type AppOpsBinding = {
  health?: () => Promise<unknown>;
  ops?: () => Promise<unknown>;
  lookup?: (q: string) => Promise<unknown>;
};

export type Kept =
  | { state: "ok"; transport: "binding" | "http"; at: number; health: AppHealth; ops: AppOpsSnapshot }
  | { state: "not-configured"; at: number }
  | { state: "error"; at: number; error: string };

export type LookupResult =
  | { state: "ok"; items: AppLookupItem[] }
  | { state: "not-supported" }
  | { state: "error"; error: string };

const TIMEOUT_MS = 5_000;
const TONES: readonly Tone[] = ["ok", "neutral", "accent", "warn", "bad"];
const clamp = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : v == null ? "" : String(v).trim().slice(0, max));
const toneOf = (v: unknown): Tone => (typeof v === "string" && (TONES as readonly string[]).includes(v) ? (v as Tone) : "neutral");
const safeLink = (v: unknown): string | undefined => {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  if (s.startsWith("/") && !s.startsWith("//")) return s.slice(0, 300);
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? s.slice(0, 300) : undefined;
  } catch {
    return undefined;
  }
};

function sanitizeHealth(raw: unknown, now: number): AppHealth | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const rawTone = r.tone ?? (r.status === "ok" ? "ok" : r.status === "degraded" ? "warn" : r.status === "down" ? "bad" : r.status);
  return {
    tone: toneOf(rawTone),
    summary: clamp(r.summary ?? r.message ?? "", 200),
    at: typeof r.at === "number" && Number.isFinite(r.at) ? r.at : now,
  };
}

function sanitizeOps(raw: unknown, now: number): AppOpsSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const metrics = Array.isArray(r.metrics)
    ? r.metrics.slice(0, 20).map((m) => {
        const o = (m ?? {}) as Record<string, unknown>;
        return { label: clamp(o.label, 60), value: clamp(o.value, 120) };
      }).filter((m) => m.label)
    : [];
  const alerts = Array.isArray(r.alerts)
    ? r.alerts.slice(0, 20).map((a, i) => {
        const o = (a ?? {}) as Record<string, unknown>;
        const href = safeLink(o.href);
        return { id: clamp(o.id, 64) || String(i), tone: toneOf(o.tone), title: clamp(o.title, 200), ...(href ? { href } : {}) };
      }).filter((a) => a.title)
    : [];
  return { metrics, alerts, at: typeof r.at === "number" && Number.isFinite(r.at) ? r.at : now };
}

function sanitizeLookup(raw: unknown): AppLookupItem[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray((raw as { items?: unknown }).items) ? (raw as { items: unknown[] }).items : [];
  return list.slice(0, 20).map((i) => {
    const o = (i ?? {}) as Record<string, unknown>;
    const detail = clamp(o.detail, 200);
    const href = safeLink(o.href);
    return { title: clamp(o.title, 200), ...(detail ? { detail } : {}), ...(href ? { href } : {}) };
  }).filter((i) => i.title);
}

function httpBase(ctx: PackContext): string | undefined {
  const raw = ctx.env.${b}_URL?.trim();
  if (!raw) return undefined;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return undefined;
    return raw.replace(/\\/+$/, "");
  } catch {
    return undefined;
  }
}

async function fetchJson(base: string, path: string, token: string | undefined, fetchFn: typeof fetch): Promise<unknown> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (token) headers.authorization = "Bearer " + token;
  const res = await fetchFn(base + path, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

export async function readAppOps(ctx: PackContext, opts: { fetchFn?: typeof fetch; now?: number } = {}): Promise<Kept> {
  const now = opts.now ?? Date.now();
  const binding = ctx.bindings.${b} as AppOpsBinding | undefined;
  if (binding && (typeof binding.health === "function" || typeof binding.ops === "function")) {
    const h = binding.health ? await within(TIMEOUT_MS, () => binding.health!()) : { ok: true as const, value: { tone: "ok", summary: "" } };
    const o = binding.ops ? await within(TIMEOUT_MS, () => binding.ops!()) : { ok: true as const, value: { metrics: [], alerts: [] } };
    if (!h.ok) return { state: "error", at: now, error: h.why };
    if (!o.ok) return { state: "error", at: now, error: o.why };
    const health = sanitizeHealth(h.value, now);
    const ops = sanitizeOps(o.value, now);
    if (!health || !ops) return { state: "error", at: now, error: "Invalid AppOps response" };
    return { state: "ok", transport: "binding", at: now, health, ops };
  }
  const base = httpBase(ctx);
  if (!base) return { state: "not-configured", at: now };
  const fetchFn = opts.fetchFn ?? fetch;
  const token = ctx.env.${b}_TOKEN?.trim() || undefined;
  const r = await within(TIMEOUT_MS, async () => {
    const [h, o] = await Promise.all([
      fetchJson(base, "/health", token, fetchFn),
      fetchJson(base, "/ops", token, fetchFn),
    ]);
    return { h, o };
  });
  if (!r.ok) return { state: "error", at: now, error: r.why };
  const health = sanitizeHealth(r.value.h, now);
  const ops = sanitizeOps(r.value.o, now);
  if (!health || !ops) return { state: "error", at: now, error: "Invalid AppOps response" };
  return { state: "ok", transport: "http", at: now, health, ops };
}

export async function lookupApp(ctx: PackContext, query: string, opts: { fetchFn?: typeof fetch } = {}): Promise<LookupResult> {
  const q = clamp(query, 120);
  if (!q) return { state: "ok", items: [] };
  const binding = ctx.bindings.${b} as AppOpsBinding | undefined;
  if (binding) {
    if (typeof binding.lookup !== "function") return { state: "not-supported" };
    const r = await within(TIMEOUT_MS, () => binding.lookup!(q));
    if (!r.ok) return { state: "error", error: r.why };
    return { state: "ok", items: sanitizeLookup(r.value) };
  }
  const base = httpBase(ctx);
  if (!base) return { state: "not-supported" };
  const fetchFn = opts.fetchFn ?? fetch;
  const token = ctx.env.${b}_TOKEN?.trim() || undefined;
  const r = await within(TIMEOUT_MS, () => fetchJson(base, "/lookup?q=" + encodeURIComponent(q), token, fetchFn));
  if (!r.ok) return { state: "error", error: r.why };
  return { state: "ok", items: sanitizeLookup(r.value) };
}
`,
    [`packs/${id}/view.ts`]: `/** ${name}'s page, Today card, and App Dossier slot. Text escapes via html\`\`; links go through safeUrl. */
import { Card, Dot, Empty, type Html, html, Item, KeyValues, List, Notice, PageHeader, Panel, Pill, safeUrl } from "dovre/pack.ts";
import type { Kept } from "./data.ts";

const norm = (s: string) => s.replace(/^.*\\//, "").trim().toLowerCase();

export function ${c}Page(k: Kept | undefined): Html {
  const body = !k
    ? Empty({ title: "Not read yet" })
    : k.state === "not-configured"
      ? Notice({ tone: "neutral", children: "Bind ${b} (hosted) or set ${b}_URL (local) in Settings → Packs." })
      : k.state === "error"
        ? Notice({ tone: "warn", children: "AppOps unavailable: " + k.error })
        : html\`\${Panel({
            title: "Health",
            children: html\`<p>\${Dot({ tone: k.health.tone })} \${k.health.summary || k.health.tone} <span class="t2">· via \${k.transport}</span></p>\`,
          })}
          \${k.ops.metrics.length ? Panel({ title: "Metrics", children: KeyValues(k.ops.metrics.map((m): [string, string] => [m.label, m.value])) }) : ""}
          \${k.ops.alerts.length ? Panel({ title: "Alerts", flush: true, children: List(k.ops.alerts.map((a) => Item({ lead: Pill({ tone: a.tone, children: a.tone }), title: a.title, href: a.href ? safeUrl(a.href) : undefined }))) }) : ""}\`;
  return html\`\${PageHeader({ title: ${n} })}<div data-live id="${id}">\${body}</div>\`;
}

export function ${c}Card(k: Kept): Html {
  const body =
    k.state === "ok"
      ? html\`<p>\${Dot({ tone: k.health.tone })} \${k.health.summary || k.health.tone}</p>\${k.ops.alerts.length ? List(k.ops.alerts.slice(0, 3).map((a) => Item({ lead: Pill({ tone: a.tone, children: a.tone }), title: a.title, href: a.href ? safeUrl(a.href) : undefined }))) : ""}\`
      : k.state === "not-configured"
        ? html\`<p class="t2">AppOps not configured.</p>\`
        : html\`<p class="t2">AppOps unavailable: \${k.error}</p>\`;
  return Card({ id: "${id}-now", title: ${n}, children: body });
}

export function ${c}DossierSlot(k: Kept | undefined, arg: { repo?: string; full?: string; name?: string }): Html | "" {
  if (!k || k.state !== "ok") return "";
  const keys = [arg.repo, arg.full, arg.name].filter((v): v is string => !!v).map(norm);
  if (!keys.includes(${JSON.stringify(id)}) && !keys.includes(${JSON.stringify(name.toLowerCase())})) return "";
  const bits = [k.health.summary, k.ops.alerts.length ? k.ops.alerts.length + " alert(s)" : ""].filter(Boolean).join(" · ");
  return html\`<div class="item">
    <div class="lead">\${Dot({ tone: k.health.tone })}</div>
    <div class="main">
      <div class="title"><a href="/${id}">${name}: \${k.health.tone}</a></div>
      \${bits ? html\`<div class="line">\${bits}</div>\` : ""}
    </div>
  </div>\`;
}
`,
    [`packs/${id}/test/${id}.test.ts`]: `/** ${name}: AppOps dual-transport, slots, MCP/lookups, and hostile-input tests. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { assertApi, assertFragment, assertScoped, testContext } from "dovre/pack-testing.ts";
import { create${c[0]!.toUpperCase() + c.slice(1)}Pack } from "../index.ts";
import { readAppOps } from "../data.ts";
import { ${c}Card, ${c}DossierSlot, ${c}Page } from "../view.ts";

const H = \`<script>alert(1)</script><img src=x onerror=alert(1)>\`;

test("${id}: valid manifest, api floor, and scoped styles", () => {
  const pack = create${c[0]!.toUpperCase() + c.slice(1)}Pack();
  assert.equal(pack.manifest.id, ${JSON.stringify(id)});
  assert.ok(pack.manifest.uses?.includes("topo"));
  assertApi(pack, join(import.meta.dirname, ".."));
  assertScoped(pack);
});

test("${id}: hostile text and javascript: links stay inert everywhere", async () => {
  const kept = {
    state: "ok" as const,
    transport: "binding" as const,
    at: 0,
    health: { tone: "warn" as const, summary: H, at: 0 },
    ops: { metrics: [{ label: H, value: H }], alerts: [{ id: "a1", tone: "bad" as const, title: H, href: "javascript:alert(1)" }], at: 0 },
  };
  for (const out of [String(${c}Page(kept)), String(${c}Card(kept)), String(${c}DossierSlot(kept, { repo: ${JSON.stringify(id)} }))]) {
    assert.ok(!out.includes("<script>") && !out.includes("<img"), "markup got through");
    assert.ok(!out.includes('href="javascript:'), "javascript: link got through");
  }
  assertFragment("page", String(${c}Page(kept)));
  assert.equal(${c}DossierSlot(kept, { repo: "other-app" }), "");
});

test("${id}: reads AppOps via Cloudflare service binding and HTTP fallback", async () => {
  const viaBinding = await readAppOps(
    testContext({
      bindings: {
        ${b}: {
          health: async () => ({ tone: "ok", summary: "healthy" }),
          ops: async () => ({ metrics: [{ label: "Users", value: 42 }], alerts: [{ id: "x", tone: "warn", title: "Slow job" }] }),
        },
      },
    }),
  );
  assert.equal(viaBinding.state, "ok");
  if (viaBinding.state === "ok") {
    assert.equal(viaBinding.transport, "binding");
    assert.equal(viaBinding.ops.metrics[0]?.value, "42");
  }

  const fakeFetch: typeof fetch = async (url) => {
    const p = new URL(String(url)).pathname;
    if (p === "/health") return Response.json({ tone: "warn", summary: "high latency" });
    if (p === "/ops") return Response.json({ metrics: [{ label: "Queue", value: "5" }], alerts: [] });
    return new Response(null, { status: 404 });
  };
  const viaHttp = await readAppOps(
    testContext({ env: { ${b}_URL: "https://app.example/ops" } }),
    { fetchFn: fakeFetch },
  );
  assert.equal(viaHttp.state, "ok");
  if (viaHttp.state === "ok") {
    assert.equal(viaHttp.transport, "http");
    assert.equal(viaHttp.health.tone, "warn");
  }

  const unconfigured = await readAppOps(testContext({}));
  assert.equal(unconfigured.state, "not-configured");
});

test("${id}: refresh populates needs, bino, orient, lookups, MCP tools, and dossier slot", async () => {
  const pack = create${c[0]!.toUpperCase() + c.slice(1)}Pack();
  const topics: string[] = [];
  const ctx = testContext({
    bindings: {
      ${b}: {
        health: async () => ({ tone: "warn", summary: "cache warm" }),
        ops: async () => ({ metrics: [{ label: "Jobs", value: "3" }], alerts: [{ id: "j1", tone: "warn", title: "Retrying" }] }),
        lookup: async (q: string) => [{ title: "Item " + q, detail: "active" }],
      },
    },
    publish: (t) => void topics.push(...t),
  });
  await pack.refresh!(ctx);
  assert.deepEqual(topics, [${JSON.stringify(id)}]);
  assert.ok((pack.needs?.(ctx) ?? []).length >= 2);
  assert.match(pack.bino?.(ctx) ?? "", /cache warm/);
  assert.match(pack.orient?.(ctx).brief?.(${JSON.stringify(id)}) ?? "", /Jobs: 3/);
  const tools = pack.tools?.(ctx) ?? [];
  assert.equal(tools.length, 2);
  assert.ok(tools.every((t) => t.readOnly));
  const hit = await tools[1]!.run({ q: "42" }, {} as never, { repo: "", cwd: "", runId: "t" } as never);
  assert.match(hit.text, /Item 42/);
  const slot = String(pack.slots?.(ctx)["topo/app-status"]?.({ repo: ${JSON.stringify(id)} }) ?? "");
  assert.match(slot, /cache warm/);
});
`,
  };
}

/** The instance's one-door test (templates/instance has the same file): written with its first pack, then left alone. */
export const DOORS_TEST = "test/imports.test.ts";
export function writeDoorsTest(into: string): string | null {
  if (existsSync(join(into, DOORS_TEST))) return null;
  mkdirSync(dirname(join(into, DOORS_TEST)), { recursive: true });
  writeFileSync(join(into, DOORS_TEST), readFileSync(join(import.meta.dirname, "..", "..", "templates", "instance", DOORS_TEST), "utf8"), { flag: "wx" });
  return DOORS_TEST;
}

/** Writes the files into `into`; refuses to touch one that's there. */
export function writeScaffold(into: string, files: Record<string, string>): string[] {
  const there = Object.keys(files).filter((p) => existsSync(join(into, p)));
  if (there.length) throw new Error(`already there: ${there.join(", ")}`);
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(dirname(join(into, p)), { recursive: true });
    writeFileSync(join(into, p), body, { flag: "wx" });
  }
  return Object.keys(files);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const flag = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
  const into = resolve(flag("--into") ?? ".");
  const from = flag("--from");
  const isApp = args.includes("--app");
  const rest = args.filter((a, i) => !a.startsWith("--") && !["--into", "--from", "--to", "--at"].includes(args[i - 1] ?? ""));
  if (rest[0] === "list") {
    try {
      for (const p of listAvailablePacks(resolvePacksRepo(from))) console.log(p);
      process.exit(0);
    } catch (e) {
      console.error(String((e as Error).message ?? e));
      process.exit(1);
    }
  }
  if (rest[0] === "add" && rest[1]) {
    try {
      const res = addPack({ id: rest[1], into, from, to: flag("--to") });
      for (const p of res.wrote) console.log(`wrote ${join(into, p)}`);
      console.log(`${rest[1]} ${res.version ?? "(no release yet: HEAD)"}`);
      if (res.wired) console.log(`wired ${res.exportName} into ${res.wired}`);
      else console.log(`\nAdd ${res.exportName} to ${join(into, "packs.ts")}.`);
      process.exit(0);
    } catch (e) {
      console.error(String((e as Error).message ?? e));
      process.exit(1);
    }
  }
  if (rest[0] === "outdated" || rest[0] === "update" || rest[0] === "track") {
    try {
      // A checkout of yours: its tags are fetched, its branch left alone. None: the CLI's own clone, made or synced.
      const repo = resolvePacksRepo(from);
      if (rest[0] !== "track") fetchTags(repo);
      const states = outdated(into, repo);
      if (rest[0] === "outdated") {
        for (const st of states) {
          console.log(describe(st));
          for (const n of st.notes ?? []) for (const l of n.lines) console.log(`  ${n.version}  ${l}`);
        }
        if (!states.length) console.log("No packs from dovre-packs here.");
      } else if (rest[0] === "track" && rest[1]) {
        const m = trackPack({ id: rest[1], into, repo, at: flag("--at") });
        console.log(`${rest[1]}: tracked at ${m.commit?.slice(0, 7)} of ${m.source}`);
      } else if (rest[0] === "update" && (rest[1] || args.includes("--all"))) {
        const ids = rest[1] ? [rest[1]] : states.filter((st) => st.tracked && !st.gone && st.upstream.length).map((st) => st.id);
        if (!ids.length) console.log("Every tracked pack is up to date.");
        for (const id of ids) {
          const r = updatePack({ id, into, repo, to: rest[1] ? flag("--to") : undefined });
          const at = (v: string | null, c: string | null) => v ?? c?.slice(0, 7) ?? "?";
          console.log(`${id}: ${at(r.fromVersion, r.from)} → ${at(r.toVersion, r.to)}${r.changes.length ? "" : " (no file changes)"}`);
          for (const c of r.changes) console.log(`  ${c.how.padEnd(7)} ${c.file}`);
          if (r.kept.length) console.log(`  kept your edits to ${r.kept.join(", ")}`);
        }
        if (ids.length) console.log("\nReview with git diff, then pnpm typecheck && pnpm test.");
      } else throw new Error(`usage: pnpm packs ${rest[0]} <id>${rest[0] === "update" ? "|--all" : ""}`);
      process.exit(0);
    } catch (e) {
      console.error(String((e as Error).message ?? e));
      process.exit(1);
    }
  }
  if (rest[0] !== "new" || !rest[1]) {
    console.error(
      "usage:\n  pnpm packs new <id> [--app] [--into <instance folder>]\n  pnpm packs add <id> [--to x.y.z] [--into <instance folder>] [--from <dovre-packs folder>]\n  pnpm packs list [--from <dovre-packs folder>]\n  pnpm packs outdated [--into …] [--from …]\n  pnpm packs update <id> [--to x.y.z]|--all [--into …] [--from …]\n  pnpm packs track <id> [--at <commit>] [--into …] [--from …]",
    );
    process.exit(2);
  }
  try {
    const id = rest[1];
    for (const p of writeScaffold(into, scaffold(id, undefined, { app: isApp }))) console.log(`wrote ${join(into, p)}`);
    const doors = writeDoorsTest(into);
    if (doors) console.log(`wrote ${join(into, doors)} (packs import core only as dovre/pack.ts; list what can't move yet)`);
    console.log(`\nAdd it to ${join(into, "packs.ts")}:\n  import { ${camel(id)}Pack } from "./packs/${id}/index.ts";\n  …and ${camel(id)}Pack in its list.`);
    if (isApp) {
      const b = envKey(id);
      console.log(`\nAppOps wiring:\n  Hosted: add service binding "${b}" (entrypoint "Ops") in wrangler.jsonc.\n  Local:  set ${b}_URL (and optional ${b}_TOKEN) in .dev.vars or Settings → Packs.`);
    }
  } catch (e) {
    console.error(String((e as Error).message ?? e));
    process.exit(1);
  }
}
