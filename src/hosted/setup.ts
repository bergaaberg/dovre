/**
 * What a hosted instance still needs (WP-N6), from its bindings: names and what to run, never a
 * value. Without the essentials (D1, its tables, Cloudflare Access) the Worker answers every
 * request with a plain setup page instead of failing; the rest shows signed in, on Settings.
 */
import { accessConfigOf } from "../access.ts";
import type { Off } from "../packs/registry.ts";
import type { D1 } from "../db.ts";
import type { SetupLine } from "../pages/settings.ts";
import { bytes } from "../format.ts";
import { MAX_BYTES } from "./snapshot.ts";
import type { PagesView } from "./hub.ts";

/** The bindings this reads: the same names as the Worker's (src/worker.ts). */
type SetupBindings = { DB?: unknown; AUTH_MODE?: unknown; CF_ACCESS_TEAM?: unknown; CF_ACCESS_AUD?: unknown; AUTH_ISSUER?: unknown; AUTH_AUD?: unknown; AUTH_JWKS_URL?: unknown; ALLOWED_EMAILS?: unknown; HUB?: unknown; ASSETS?: unknown; GITHUB_TOKEN?: unknown; INSTANCE_REPO?: unknown; CF_AIG_TOKEN?: unknown; BINO_VIA?: unknown; ASSISTANT_VIA?: unknown; ASSISTANT_API_KEY?: unknown; ANTHROPIC_API_KEY?: unknown; OPENAI_API_KEY?: unknown; GEMINI_API_KEY?: unknown; BRIDGE_CLIENT_ID?: unknown; BRIDGE_KEY?: unknown };

const set = (v: unknown) => typeof v === "string" && v.trim() !== "";
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const isDb = (v: unknown): v is D1 => !!v && typeof (v as D1).prepare === "function";

/** Each line: on or off, what it gives, and how to turn it on. `needed`: nothing works without it. */
type HostedLine = SetupLine & { needed?: boolean };

/** What the instance has and lacks. `tables`: whether D1's migrations are applied (checked by tablesOk). `githubToken`: the instance brings its own token provider. */
export function hostedSetup(b: SetupBindings, o: { tables?: boolean; off?: Off[]; githubToken?: boolean; /** How big the newest snapshot is as it's kept (src/hosted/snapshot.ts); unset before the first gather. */ snapshotBytes?: number; /** The pages listening on the hub now (src/hosted/hub.ts); unset without a hub. */ pages?: PagesView; /** Packs with a server (Pack.server): its name and the binding it's reached through. */ servers?: { name: string; binding: string }[] } = {}): HostedLine[] {
  // The same check the verifier makes (src/access.ts): Access, or another issuer, fully and validly set.
  const access = (str(b.AUTH_MODE)?.trim().toLowerCase() === "passkey") || !!accessConfigOf({ CF_ACCESS_TEAM: str(b.CF_ACCESS_TEAM), CF_ACCESS_AUD: str(b.CF_ACCESS_AUD), AUTH_ISSUER: str(b.AUTH_ISSUER), AUTH_AUD: str(b.AUTH_AUD), AUTH_JWKS_URL: str(b.AUTH_JWKS_URL) });
  // With the built-in login the dial proves BRIDGE_KEY itself (#522): no service token.
  const builtIn = str(b.AUTH_MODE)?.trim().toLowerCase() === "passkey";
  const bridge = [builtIn || set(b.BRIDGE_CLIENT_ID), set(b.BRIDGE_KEY)];
  // The same choice hostedModelRoute makes (src/hosted/hub.ts): ASSISTANT_VIA=api-key goes straight to the provider.
  const direct = String(str(b.ASSISTANT_VIA) ?? str(b.BINO_VIA) ?? "").trim().toLowerCase() === "api-key";
  const lines: HostedLine[] = [
    { name: "Database (D1)", on: isDb(b.DB), needed: true, what: "Dovre's own tables: settings, My list, the snapshot", fix: "Create one (`wrangler d1 create <name>`) and bind it as DB in wrangler.jsonc, with migrations_dir pointing at core's migrations/." },
    { name: "Its tables", on: isDb(b.DB) && o.tables !== false, needed: true, what: "D1's migrations applied", fix: "`wrangler d1 migrations apply <name> --remote` (the template's deploy script does it first)." },
    { name: "Who gets in", on: access, needed: true, what: "Every request carries a signed token from Cloudflare Access or your own issuer, or a session from the built-in passkey login, and is checked against it", fix: "Set the var AUTH_MODE to passkey for the built-in login (provision prints the link that makes your passkey). Or make a self-hosted Access application for the domain, then set the vars CF_ACCESS_TEAM (the team name) and CF_ACCESS_AUD (its AUD tag). Or, for another issuer: AUTH_ISSUER (https), AUTH_AUD, and AUTH_JWKS_URL if its keys aren't at /.well-known/jwks.json." },
    { name: "Allowed emails", on: set(b.ALLOWED_EMAILS), what: "Only these people, even if the Access policy lets more through", fix: "Set the var ALLOWED_EMAILS (comma-separated)." },
    { name: "Live pages and review checks (HUB)", on: !!b.HUB, what: "Pages update by themselves; review checks run", fix: "Bind the Durable Object: durable_objects HUB → DovreHub, a new_sqlite_classes migration, and `export { DovreHub } from \"dovre/hosted/hub.ts\"` in worker.ts." },
    { name: "Icons and fonts (ASSETS)", on: !!b.ASSETS, what: "The app icon, Nordwand Mono and packs' WebAssembly files", fix: "build: { command: \"node ../dovre/src/packs/assets.ts --out .assets\" } and assets: { directory: \".assets\", binding: \"ASSETS\", run_worker_first: true } in wrangler.jsonc." },
    { name: "GitHub", on: !!o.githubToken || set(b.GITHUB_TOKEN), what: "Pull requests and deploys on Today", fix: "Sign in with GitHub (`pnpm instance provision <dir> --github`), or `wrangler secret put GITHUB_TOKEN` (a fine-grained token, read-only on the repos you track)." },
    { name: "Add packs from here", on: set(b.INSTANCE_REPO), what: "Packs' Add opens a PR on the instance repo; merge it and deploy", fix: "Set the var INSTANCE_REPO (the instance repo, owner/name) and give the GitHub token contents and pull-request write on that one repo." },
    direct
      ? { name: "Review model (your key)", on: [b.ASSISTANT_API_KEY, b.ANTHROPIC_API_KEY, b.OPENAI_API_KEY, b.GEMINI_API_KEY].some(set), what: "Reviews and checks, straight from the provider with your key", fix: "`wrangler secret put ASSISTANT_API_KEY` (an Anthropic, OpenAI or Gemini key)." }
      : { name: "Review model (AI Gateway)", on: set(b.CF_AIG_TOKEN), what: "Reviews and checks, through Cloudflare AI Gateway", fix: "Make a gateway (AI_GATEWAY, default dovre) with your Anthropic key in it, then `wrangler secret put CF_AIG_TOKEN`. Or ASSISTANT_VIA=api-key with ASSISTANT_API_KEY, straight to the provider." },
    {
      name: "The Mac's agents (bridge)",
      on: bridge[0]! && bridge[1]!,
      what: bridge[0] !== bridge[1] ? "Half set up: it needs both, so /bridge stays closed" : "Your Mac's agent sessions, from here",
      fix: "An Access service token with a Service Auth policy: its client id as the var BRIDGE_CLIENT_ID, and `wrangler secret put BRIDGE_KEY` (the same key as the Mac's .dev.vars). README: Run it hosted.",
    },
  ];
  // The snapshot a fresh start draws first: one over a row's size isn't kept, which only a log line said (#540).
  if (o.snapshotBytes !== undefined) {
    const big = o.snapshotBytes > MAX_BYTES;
    lines.push({
      name: "Kept snapshot",
      on: !big,
      ...(!big && o.snapshotBytes > MAX_BYTES * 0.8 ? { warn: true } : {}),
      what: big ? `${bytes(o.snapshotBytes)}, over the ${bytes(MAX_BYTES)} that can be kept: a fresh start gathers before it draws` : `${bytes(o.snapshotBytes)} of the ${bytes(MAX_BYTES)} that can be kept: a fresh start draws it at once`,
      fix: "Past that size a fresh start shows “Gathering” until the forge answers. It shrinks with fewer open PRs and waiting deploys in the owners' repos (REPO_OWNERS).",
    });
  }
  // The pages listening on the hub, so the room is seen before it's felt (#539).
  if (o.pages) {
    const p = o.pages;
    const near = p.sockets > p.max * 0.8;
    const said = `${p.sockets} listening${p.people ? ` for ${p.people} ${p.people === 1 ? "person" : "people"}` : ""}, of ${p.max} at once (${p.mine} a person)`;
    lines.push({
      name: "Live pages",
      on: true,
      ...(near || p.streams > 0 ? { warn: true } : {}),
      what: p.streams > 0 ? `${said}; ${p.streams} on the fallback stream, which keeps the hub awake` : said,
      fix: "A page past the room looks again each minute instead of hearing changes at once. A page whose socket never opened falls back to a stream: a proxy or browser that blocks WebSockets is the usual cause.",
    });
  }
  for (const sv of o.servers ?? [])
    lines.push({ name: `Pack server: ${sv.name}`, on: !!(b as Record<string, unknown>)[sv.binding], what: "What the pack runs apart from the app, in a Worker of its own", fix: `\`node ../dovre/src/packs/servers.ts --out .servers --deploy\` (it prints the line), then a service binding ${sv.binding} in wrangler.jsonc's "services".` });
  for (const c of o.off ?? []) lines.push({ name: `Pack: ${c.name}`, on: false, what: c.why, fix: "Packs (under You) says what it needs." });
  return lines;
}

/** Whether D1's migrations are applied (the settings table answers). */
export async function tablesOk(db: unknown): Promise<boolean> {
  if (!isDb(db)) return false;
  try {
    await db.prepare("SELECT key FROM settings LIMIT 1").first();
    return true;
  } catch {
    return false;
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const code = (s: string) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>");

/** The page shown to anyone before the essentials are there: what's missing and how to add it, nothing else. */
export function setupPage(lines: HostedLine[]): string {
  const missing = lines.filter((l) => l.needed && !l.on);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta name="color-scheme" content="light dark"><title>Dovre · not set up yet</title>
<style>body{margin:0 auto;max-width:42rem;padding:2rem 1rem;font:15px/1.55 ui-monospace,Menlo,Consolas,monospace}h1{font-size:1.4rem}li{margin:0 0 1rem}code{padding:0 .2em;border-radius:4px;background:color-mix(in srgb,currentColor 10%,transparent)}.t2{opacity:.75}</style></head>
<body><h1>Dovre isn't set up yet</h1>
<p class="t2">This Worker runs, but it needs these before it shows anything. Nobody gets in until Access is set up.</p>
<ol>${missing.map((l) => `<li><strong>${esc(l.name)}</strong>: ${esc(l.what)}.<br><span class="t2">${code(l.fix ?? "")}</span></li>`).join("")}</ol>
<p class="t2">The instance template and its README: core's templates/instance.</p>
</body></html>`;
}
