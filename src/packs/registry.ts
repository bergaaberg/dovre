/**
 * Which packs run here, and the core's side of each hook (PLAN D23). Every hook is isolated: a
 * pack that throws or is slow shows as such, and never takes a page, a cron run or another pack
 * down with it.
 */
import type { Need } from "../home/needs.ts";
import { safeUrl } from "../pages/parts.ts";
import type { Html } from "../ui/kit.ts";
import type { NavItem } from "../html.ts";
import { boxed, guardHtml, isHtml } from "./guard.ts";
import type { Note } from "../notify.ts";
import type { ActSpec } from "./core/assistant/bino/acts.ts";
import { type LookupSpec, resultOf } from "./core/assistant/bino/lookups.ts";
import { appsOf, defaultBinoOf } from "./core/assistant/bino/context.ts";
import { currentViewer, sees } from "../viewer.ts";
import { apiGap } from "./api.ts";
import { migratePack, migrationsGap } from "./migrations.ts";
import { type ActDone, type ActKind, type LookupKind, type Bit, type Pack, type PackAgentRun, type PackContext, type PackManifest, type PackNote, type PackOrient, type PackShares, type PackStat, type Pulse, type StatUnit, type Dock, type Glance, type Lane, type RingDecl, type SlotMap, type SlotName, type TodayCard } from "./types.ts";

/**
 * A pack that doesn't run here, and why; its manifest when it had a readable one (the Packs page
 * shows its settings). `needs`: off only because these packs it requires are, so it comes back with them.
 */
export type Off = { id: string; name: string; why: string; manifest?: PackManifest; pack?: Pack; needs?: string[] };
export type Active = { on: Pack[]; off: Off[] };

type ActiveOpts = {
  env: Record<string, string | undefined>;
  /** The Worker's bindings (hosted); empty locally. */
  bindings?: Record<string, unknown>;
  hosted: boolean;
  /** Settings whose secret reference couldn't be read, with why (src/secrets.ts). */
  unread?: Record<string, string>;
  /** Is this CLI on PATH (local)? */
  which?: (bin: string) => string | undefined;
};

/** Why a required setting is missing: unset, or its reference can't be read (#416). */
export const missingWhy = (key: string, unread?: Record<string, string>): string => (unread?.[key] ? `can't read ${key}: ${unread[key]}` : `${key} isn't set`);

const ID = /^[a-z][a-z0-9-]{0,31}$/;
const OFF = /^(off|false|no|0)$/i;
/** A pack's id as its switch names it: PACK_<ID>. */
const envId = (id: string) => id.toUpperCase().replace(/-/g, "_");

/** Sorts packs into those that run here and those that don't, each with its reason. */
export function activePacks(packs: Pack[], opts: ActiveOpts): Active {
  const on: Pack[] = [];
  const off: Off[] = [];
  const seen = new Set<string>();
  for (const c of packs) {
    const m = c.manifest;
    const no = (why: string) => off.push({ id: m?.id ?? "?", name: m?.name ?? m?.id ?? "?", why, ...(m && typeof m === "object" ? { manifest: m } : {}) });
    if (!m || !ID.test(m.id)) no("its id isn't lowercase letters, digits and dashes");
    else if (seen.has(m.id)) no("another pack has the same id");
    else if (apiGap(m.api)) no(apiGap(m.api)!);
    else if (migrationsGap(c)) no(migrationsGap(c)!);
    else if (OFF.test((opts.env[`PACK_${envId(m.id)}`] ?? "").trim())) no(`switched off in .dev.vars or the environment (PACK_${envId(m.id)}=off)`);
    else if (opts.hosted && m.execution === "local-only") no("runs only on a machine, not hosted");
    else if (!opts.hosted && m.execution === "hosted-only") no("runs only hosted (it needs the Worker's bindings)");
    else if (opts.hosted && m.requiredBindings?.some((b) => !(b in (opts.bindings ?? {})))) no(`missing binding ${m.requiredBindings.find((b) => !(b in (opts.bindings ?? {})))}`);
    else if (!opts.hosted && m.requiredBinaries?.some((b) => !opts.which?.(b))) no(`${m.requiredBinaries.find((b) => !opts.which?.(b))} isn't on PATH`);
    else if (m.settings?.some((s) => s.required && !opts.env[s.key]?.trim())) off.push({ id: m.id, name: m.name ?? m.id, why: missingWhy(m.settings.find((s) => s.required && !opts.env[s.key]?.trim())!.key, opts.unread), manifest: m, pack: c });
    else {
      seen.add(m.id);
      on.push(c);
      continue;
    }
    if (m && ID.test(m.id)) seen.add(m.id);
  }
  const active = { on, off };
  settleRequires(active);
  return active;
}

/** The packs a manifest requires: valid ids, each once, itself left out. */
export const requiresOf = (m: PackManifest | undefined): string[] =>
  Array.isArray(m?.requires) ? [...new Set(m.requires.filter((r): r is string => typeof r === "string" && ID.test(r) && r !== m.id))] : [];
/** The packs it takes the place of (`replaces`, API 2.3). */
export const replacesOf = (m: PackManifest | undefined): string[] =>
  Array.isArray(m?.replaces) ? [...new Set(m.replaces.filter((r): r is string => typeof r === "string" && ID.test(r) && r !== m.id))] : [];
/** The packs it reads while they're on (`uses`, API 1.11): it stays on without them. */
export const usesOf = (m: PackManifest | undefined): string[] =>
  Array.isArray(m?.uses) ? [...new Set(m.uses.filter((r): r is string => typeof r === "string" && ID.test(r) && r !== m.id))] : [];

/**
 * Packs that require others (#326), settled after any change to what's on: a pack off only for
 * its required packs (`needs`) comes back once they're all on; an on pack whose required pack
 * isn't on goes off, saying which (a chain falls together, a loop stays off); and `on` is put in
 * order, each after what it requires, the rest as they were. Changes the lists in place (the
 * refresher holds `on`). Returns the packs that came back, for the caller to start.
 */
export function settleRequires(active: Active): Pack[] {
  const back: Pack[] = [];
  for (const o of [...active.off]) {
    if (!o.needs || !o.pack) continue;
    active.off.splice(active.off.indexOf(o), 1);
    active.on.push(o.pack);
    back.push(o.pack);
  }
  const placed: Pack[] = [];
  const ids = new Set<string>();
  let rest = [...active.on];
  for (let moved = true; moved; ) {
    moved = false;
    for (const c of [...rest]) {
      if (!requiresOf(c.manifest).every((r) => ids.has(r))) continue;
      placed.push(c);
      ids.add(c.manifest.id);
      rest = rest.filter((x) => x !== c);
      moved = true;
    }
  }
  const nameOf = (id: string) => active.on.find((c) => c.manifest.id === id)?.manifest.name ?? active.off.find((o) => o.id === id)?.name;
  for (const c of rest) {
    const needs = requiresOf(c.manifest).filter((r) => !ids.has(r));
    const r = needs[0]!;
    const name = nameOf(r);
    const pending = rest.some((x) => x.manifest.id === r);
    const why = !name ? `needs the ${r} pack, which isn't installed` : pending ? `needs ${name}, which can't run either` : `needs ${name}, which is off`;
    active.off.push({ id: c.manifest.id, name: c.manifest.name, why, manifest: c.manifest, pack: c, needs });
  }
  active.on.splice(0, active.on.length, ...placed);
  return back.filter((c) => placed.includes(c));
}

/**
 * Switched off on the Packs page (Settings → Layout's list), with what requires it: for each
 * pack that's off this way, the id of the switched-off pack that holds it (itself when it's switched off).
 */
/** What holds a pack `via: "forge"` off while there's no code host (#421): not a pack id, which starts with a letter. */
export const NO_CODE_HOST = "-code-host";

export function heldOff(on: Pack[], switchedOff: string[], o: { /** No code host (#421): the packs `via: "forge"` are held, by NO_CODE_HOST. */ noForge?: boolean } = {}): Map<string, string> {
  const held = new Map<string, string>();
  // Taken over by a pack that replaces it (`replaces`, API 2.3): held, but what requires it isn't.
  const replaced = new Set<string>();
  const settle = () => {
    for (let changed = true; changed; ) {
      changed = false;
      for (const c of on) {
        const id = c.manifest.id;
        if (held.has(id)) continue;
        const by = switchedOff.includes(id) ? id : o.noForge && c.manifest.via === "forge" ? NO_CODE_HOST : requiresOf(c.manifest).find((r) => held.has(r) && !replaced.has(r));
        if (by) {
          held.set(id, by === id || by === NO_CODE_HOST ? by : held.get(by)!);
          changed = true;
        }
      }
    }
  };
  settle();
  // In order, so of two packs replacing each other the first one stays; one that's replaced itself
  // gives back what it took.
  for (const c of on) {
    if (held.has(c.manifest.id)) continue;
    for (const r of replacesOf(c.manifest)) {
      if (held.has(r) || !on.some((p) => p.manifest.id === r)) continue;
      held.set(r, c.manifest.id);
      replaced.add(r);
      for (const [id, by] of held) if (by === r && replaced.has(id)) (held.delete(id), replaced.delete(id));
    }
  }
  settle();
  return held;
}

/** A hook's answer within `ms`, or why not. */
export async function within<T>(ms: number, run: () => T | Promise<T>): Promise<{ ok: true; value: T } | { ok: false; why: string }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      Promise.resolve().then(run),
      new Promise<never>((_, rej) => {
        timer = setTimeout(() => rej(new Error(`took longer than ${ms} ms`)), ms);
      }),
    ]);
    return { ok: true, value };
  } catch (e) {
    return { ok: false, why: String((e as Error)?.message ?? e) };
  } finally {
    clearTimeout(timer);
  }
}

/** The same synchronously, for hooks that must answer from memory (nav, pages). */
export function safely<T>(run: () => T, fallback: T, onError?: (e: unknown) => void): T {
  try {
    return run();
  } catch (e) {
    onError?.(e);
    return fallback;
  }
}

/** What every pack puts in one named place on a core page; a pack that throws puts nothing there. */
export type Fill = <K extends SlotName>(name: K, arg: SlotMap[K]["arg"]) => SlotMap[K]["out"][];

export function fillOf(on: () => Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void): Fill {
  return (name, arg) =>
    on().flatMap((c) => {
      if (!c.slots) return [];
      const out = safely(
        () => {
          // Core's places only: another pack's ("<host id>/<name>", fillOwnOf) isn't asked for here.
          const f = (c.slots!(ctxOf(c)) as { [P in SlotName]?: (arg: SlotMap[P]["arg"]) => SlotMap[P]["out"] })[name];
          return f ? [guardSlot(name, f(arg), c, (line) => log(c.manifest.id, line))] : [];
        },
        [],
        (e) => log(c.manifest.id, `slot ${name}: ${(e as Error)?.message ?? e}`),
      );
      return out;
    });
}

const HOST = /^[a-z][a-z0-9.-]{0,39}$/;
/** The places a manifest says other packs may fill (`hosts`, API 1.39): a lowercase name each, once, with what goes there. */
export const hostsOf = (m: PackManifest | undefined): { name: string; about: string }[] => {
  const seen = new Set<string>();
  return (Array.isArray(m?.hosts) ? m.hosts : []).flatMap((h) => (h && typeof h.name === "string" && HOST.test(h.name) && !seen.has(h.name) && seen.add(h.name) ? [{ name: h.name, about: typeof h.about === "string" ? h.about.replace(/\s+/g, " ").trim().slice(0, 200) : "" }] : []));
};

/** The other packs' places a pack fills (the `"<host id>/<name>"` keys of its `slots`), for the Packs page. */
export function fillsOf(c: Pack, ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void): string[] {
  if (!c.slots) return [];
  return safely(() => Object.keys(c.slots!(ctxOf(c)) ?? {}).filter((k) => /^[a-z][a-z0-9-]{0,31}\/[a-z][a-z0-9.-]{0,39}$/.test(k)), [], (e) => log(c.manifest.id, `slots: ${(e as Error)?.message ?? e}`));
}

/**
 * What the other packs put in a place of a pack's own (`ctx.fillOwn`, #477), routed as `fill` is:
 * shown packs only, each isolated, its markup checked. The place must be one the host's manifest
 * lists, the filler must list the host in `uses` or `requires`, and each filler gets its own copy
 * of `arg`, which has to be plain data.
 */
export function fillOwnOf(on: () => Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void): (host: Pack, name: string, arg: unknown) => (Html | "")[] {
  const said = new Set<string>();
  const once = (id: string, line: string) => {
    if (said.size >= 500 || said.has(`${id} ${line}`)) return;
    said.add(`${id} ${line}`);
    log(id, line);
  };
  return (host, name, arg) => {
    const id = host.manifest.id;
    if (typeof name !== "string" || !hostsOf(host.manifest).some((h) => h.name === name)) {
      once(id, `fillOwn ${String(name).slice(0, 40)}: not one of its manifest's hosts`);
      return [];
    }
    const key = `${id}/${name}` as const;
    const copy = safely(() => [structuredClone(arg)], undefined, () => once(id, `fillOwn ${name}: its arg isn't plain data`));
    if (!copy) return [];
    return on().flatMap((c) => {
      if (c === host || !c.slots) return [];
      return safely<(Html | "")[]>(
        () => {
          const f = c.slots!(ctxOf(c))[key];
          if (typeof f !== "function") return [];
          if (!usesOf(c.manifest).includes(id) && !requiresOf(c.manifest).includes(id)) {
            once(c.manifest.id, `slot ${key}: not asked, ${id} isn't in its uses or requires`);
            return [];
          }
          const out = guardHtml(f(structuredClone(copy[0])), c.manifest.name, `slot ${key}`, (line) => log(c.manifest.id, line));
          return typeof out === "string" || isHtml(out) ? [out as Html | ""] : [];
        },
        [],
        (e) => log(c.manifest.id, `slot ${key}: ${(e as Error)?.message ?? e}`),
      );
    });
  };
}

/** Slots that take a block of their own: what a pack puts there goes in its box (src/packs/guard.ts). The rest sit in a line or a row of buttons, and are only checked. */
const BLOCK_SLOTS = new Set<SlotName>(["today.hero", "agents.panel", "todo.proposals", "pr.lead", "work.new"]);

/** A pack's answer to a slot, its markup checked (and boxed where the slot is a block). */
function guardSlot<K extends SlotName>(name: K, out: SlotMap[K]["out"], c: Pack, log: (line: string) => void): SlotMap[K]["out"] {
  const where = `slot ${name}`;
  if (name === "pr.facts" && Array.isArray(out)) return (out as [string, Html][]).map(([k, v]) => [k, guardHtml(v, c.manifest.name, where, log)]) as SlotMap[K]["out"];
  if (out && BLOCK_SLOTS.has(name)) return boxed(out as Html, c.manifest.id, c.manifest.name, where, log) as SlotMap[K]["out"];
  return guardHtml(out, c.manifest.name, where, log) as SlotMap[K]["out"];
}

const RING = /^[a-z][a-z0-9-]{0,31}$/;
const TONES = new Set(["bad", "warn", "accent", "ok", "neutral"]);
const cut = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
const oneLine = (v: unknown, n: number) => cut(v, n).replace(/[\u0000-\u001f\u007f]+/g, " ").trim();

/**
 * The kinds of notification the packs add (manifest rings), for Settings and the policy. A kind
 * that isn't lowercase, or that the core (`taken`) or an earlier pack has, is left out and logged.
 */
export function ringsOf(on: Pack[], taken: string[], log: (id: string, line: string) => void): (RingDecl & { pack: string })[] {
  const seen = new Set(taken);
  const out: (RingDecl & { pack: string })[] = [];
  for (const c of on)
    for (const r of c.manifest.rings ?? []) {
      if (!r || !RING.test(String(r.kind)) || seen.has(r.kind)) {
        log(c.manifest.id, `ring ${String(r?.kind).slice(0, 40)}: refused (not lowercase, or another has it)`);
        continue;
      }
      seen.add(r.kind);
      out.push({ pack: c.manifest.id, kind: r.kind, label: cut(r.label, 120) || r.kind, hint: cut(r.hint, 160) || undefined, ...(r.off === true ? { off: true } : {}) });
    }
  return out;
}

/** A pack's stat after the checks: ids under the pack's, text cut, numbers finite or left out. */
export type StatOut = { id: string; pack: string; packName: string; title: string; meta?: string; unit: StatUnit; empty?: string } & (
  | { kind: "chart"; chart: "columns" | "lines"; stacked: boolean; partialLast: boolean; labels: string[]; tips: string[]; series: { name: string; values: (number | undefined)[] }[] }
  | { kind: "tile"; value?: number; note?: string; trend?: (number | undefined)[] }
  | { kind: "bars"; bars: { label: string; sub?: string; href: string | undefined; value: number; note?: string; warn: boolean }[] }
);

const UNITS = new Set<StatUnit>(["count", "money", "hours", "days", "percent"]);
const STAT_ID = /^[a-z][a-z0-9-]{0,40}$/;
const nums = (v: unknown, n: number) => (Array.isArray(v) ? v.slice(0, n).map(num) : []);

/**
 * Every pack's panels for /stats (PackStat), checked: at most 12 a pack, ids under the pack's
 * (`<pack>:<id>`, unique), 60 labels, two series, 30 bars with safe links, text cut to size. A pack that throws adds nothing and is logged.
 */
export function statsFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, weeks: number, log: (id: string, line: string) => void, days?: number): StatOut[] {
  return on.flatMap((c) => {
    if (!c.stats) return [];
    const pack = c.manifest.id;
    const got = safely(() => c.stats!(ctxOf(c), days ? { weeks, days } : { weeks }), [] as PackStat[], (e) => log(pack, `stats: ${(e as Error)?.message ?? e}`));
    if (!Array.isArray(got)) return [];
    const seen = new Set<string>();
    return got.slice(0, 12).flatMap((st): StatOut[] => {
      if (!st || typeof st.id !== "string" || !STAT_ID.test(st.id) || seen.has(st.id) || typeof st.title !== "string" || !st.title.trim()) return [];
      seen.add(st.id);
      const base = { id: `${pack}:${st.id}`, pack, packName: c.manifest.name, title: st.title.slice(0, 80), meta: cut(st.meta, 80) || undefined, unit: UNITS.has(st.unit as StatUnit) ? (st.unit as StatUnit) : "count", empty: cut(st.empty, 200) || undefined };
      if ("labels" in st && Array.isArray(st.labels)) {
        const labels = st.labels.slice(0, 60).map((l) => cut(l, 24));
        const tips = labels.map((l, i) => cut(Array.isArray(st.tips) ? st.tips[i] : undefined, 80) || l);
        const series = (Array.isArray(st.series) ? st.series : []).slice(0, 2).filter((x) => x && typeof x.name === "string").map((x) => ({ name: x.name.slice(0, 40), values: nums(x.values, labels.length) }));
        return [{ ...base, kind: "chart", chart: st.chart === "lines" ? "lines" : "columns", stacked: st.stacked === true, partialLast: st.partialLast === true, labels, tips, series }];
      }
      if ("bars" in st && Array.isArray(st.bars)) {
        const bars = st.bars.slice(0, 30).flatMap((b) => {
          const value = num(b?.value);
          if (!b || typeof b.label !== "string" || !b.label.trim() || value === undefined) return [];
          return [{ label: b.label.slice(0, 60), sub: cut(b.sub, 120) || undefined, href: typeof b.href === "string" && b.href ? safeUrl(b.href) : undefined, value, note: cut(b.note, 80) || undefined, warn: b.warn === true }];
        });
        return [{ ...base, kind: "bars", bars }];
      }
      if ("value" in st) return [{ ...base, kind: "tile", value: num(st.value), note: cut(st.note, 120) || undefined, trend: Array.isArray(st.trend) ? nums(st.trend, 60) : undefined }];
      return [];
    });
  });
}

/** Whom a need names (`PackNeed.person`): undefined for no one, null when it's there but isn't an address. */
const personOf = (n: { person?: unknown }): string | undefined | null => {
  if (n.person === undefined) return undefined;
  const p = typeof n.person === "string" ? n.person.trim().toLowerCase() : "";
  return p && p.length <= 254 ? p : null;
};

/**
 * What a pack's `needs` gave, without the needs that name someone other than whoever this is read
 * for (`PackNeed.person`, API 2.7; `sees` in src/viewer.ts). Read for no one (local, a hub's
 * listener), a need that names anyone is left out; so is one whose `person` isn't an address,
 * which is never widened to everyone. Every reader of a pack's needs goes through here.
 */
export function needsSeen<T>(got: T, viewer: string | undefined = currentViewer()): T {
  if (!Array.isArray(got)) return got;
  return got.filter((n) => {
    if (!n || typeof n !== "object" || (n as { person?: unknown }).person === undefined) return true;
    const p = personOf(n);
    return !!p && sees(viewer, p);
  }) as T;
}

/**
 * What every pack says needs me, as the core's needs: keys under the pack's id, text cut to size,
 * an href that isn't a path here or http(s) made harmless, a ring only when it's one the pack
 * declared (and `rings` kept), and only the needs for whoever this is read for (`needsSeen`). A
 * pack that throws adds nothing and is logged.
 */
export function needsFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, rings: { pack: string; kind: string }[], log: (id: string, line: string) => void): Need[] {
  return on.flatMap((c) => {
    if (!c.needs) return [];
    const id = c.manifest.id;
    const mine = new Set(rings.filter((r) => r.pack === id).map((r) => r.kind));
    const got = needsSeen(safely(() => c.needs!(ctxOf(c)), [], (e) => log(id, `needs: ${(e as Error)?.message ?? e}`)));
    if (!Array.isArray(got)) return [];
    return got.slice(0, 50).flatMap((n): Need[] => {
      if (!n || typeof n.key !== "string" || typeof n.title !== "string" || !n.title.trim()) return [];
      const rank = typeof n.rank === "number" && Number.isFinite(n.rank) ? Math.max(0, Math.min(4, Math.round(n.rank))) : 2;
      return [
        {
          kind: "pack",
          pack: id,
          label: cut(n.label, 40) || c.manifest.name,
          key: `${id}:${n.key.slice(0, 200)}`,
          ring: typeof n.ring === "string" && mine.has(n.ring) ? n.ring : undefined,
          rank,
          at: typeof n.at === "number" && Number.isFinite(n.at) ? n.at : 0,
          title: n.title.slice(0, 200),
          line: cut(n.line, 300) || undefined,
          href: safeUrl(n.href),
          tone: TONES.has(n.tone) ? n.tone : "neutral",
          ...(personOf(n) ? { person: personOf(n)! } : {}),
        },
      ];
    });
  });
}

/**
 * A pack's one-off notification (`PackContext.ring`) as the core rings it: only a kind it declared
 * (and the core accepted), its text cut, its link made safe, its tag kept under its id. Else nothing.
 */
export function noteFrom(id: string, n: PackNote, rings: { pack: string; kind: string }[]): Note | undefined {
  if (!n || typeof n.kind !== "string" || !rings.some((r) => r.pack === id && r.kind === n.kind)) return undefined;
  const title = cut(n.title, 200).trim();
  if (!title || typeof n.tag !== "string" || !n.tag) return undefined;
  return { title, body: cut(n.body, 200), url: safeUrl(n.href) ?? "/", tag: `${id}:${n.tag.slice(0, 200)}`, kind: n.kind };
}

const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(99, Math.round(v))) : 0);

/** The packs' pulses summed (`pulse`, or the old `avatar`): counts each kept to 0–99; troubles a line each, cut to size, links only to this app's paths. One that throws adds none. */
export function pulseFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void): Omit<Pulse, "busy"> {
  const out: Omit<Pulse, "busy"> = { working: 0, asking: 0, trouble: [] };
  for (const c of on) {
    const a = pulseOf(c, ctxOf, log);
    if (!a) continue;
    out.working += a.working;
    out.asking += a.asking;
    if (a.onDuty) out.onDuty = true;
    if (a.trouble && out.trouble.length < 5) out.trouble.push(a.trouble);
  }
  return out;
}

/** One pack's pulse, checked: its counts, and its trouble with a line of 80 and an href of its own. */
function pulseOf(c: Pack, ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void): { working: number; asking: number; onDuty: boolean; trouble?: Pulse["trouble"][number] } | undefined {
  const f = c.pulse;
  if (!f) return undefined;
  const a = safely(() => f.call(c, ctxOf(c)), undefined, (e) => log(c.manifest.id, `pulse: ${(e as Error)?.message ?? e}`));
  if (!a || typeof a !== "object") return undefined;
  const t = a.trouble;
  const href = t && typeof t.href === "string" && t.href.startsWith("/") && !t.href.startsWith("//") && !t.href.includes("\\") ? t.href.slice(0, 200) : undefined;
  const trouble = t && (t.level === "storm" || t.level === "fire") && typeof t.why === "string" && t.why.trim() ? { level: t.level, why: t.why.trim().replace(/\s+/g, " ").slice(0, 80), ...(href ? { href } : {}) } : undefined;
  return { working: count(a.working), asking: count(a.asking), onDuty: a.onDuty === true, ...(trouble ? { trouble } : {}) };
}

/** A pack on Today's "Your apps" (#421): its name, its first page, its two numbers, and its pulse. */
export type AppRow = { id: string; name: string; href?: string; glance: Glance[]; working: number; asking: number; trouble?: Pulse["trouble"][number] };

/** Every shown pack but Dovre's own, as "Your apps" lists it, with the checks the briefing, the pulse and the menu make. */
export function appsFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void, core: string[] = []): AppRow[] {
  return on
    .filter((c) => !core.includes(c.manifest.id))
    .map((c) => {
      const p = pulseOf(c, ctxOf, log);
      return { id: c.manifest.id, name: c.manifest.name, href: navFrom([c], ctxOf, log)[0]?.href, glance: glanceOf(c, ctxOf, log), working: p?.working ?? 0, asking: p?.asking ?? 0, ...(p?.trouble ? { trouble: p.trouble } : {}) };
    });
}

/** The PR links the packs' pages show (`linked`), for the gather to look up: links only, 200 at most. */
export function linkedFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void): string[] {
  const out = new Set<string>();
  for (const c of on) {
    if (!c.linked) continue;
    const got = safely(() => c.linked!(ctxOf(c)), [], (e) => log(c.manifest.id, `linked: ${(e as Error)?.message ?? e}`));
    if (!Array.isArray(got)) continue;
    for (const u of got.slice(0, 200)) if (typeof u === "string" && u.length <= 500 && /^https:\/\//.test(u)) out.add(u);
  }
  return [...out].slice(0, 200);
}

/** What every pack's `beforePage` gets together before a page goes out. */
export const BEFORE_PAGE_MS = 1500;
/** What every pack's Today cards get together. */
export const TODAY_MS = 250;

/** Each pack's `beforePage`, together, `ms` at most; one that throws or hangs only logs. */
export async function beforePages(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void, ms = BEFORE_PAGE_MS): Promise<void> {
  const each = on.filter((c) => c.beforePage).map((c) =>
    Promise.resolve()
      .then(() => c.beforePage!(ctxOf(c)))
      .catch((e) => log(c.manifest.id, `beforePage: ${(e as Error)?.message ?? e}`)),
  );
  if (!each.length) return;
  let t: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.all(each), new Promise<void>((res) => (t = setTimeout(res, ms)))]).finally(() => clearTimeout(t));
}

/** Each pack's bar for the top of every page (`banner`); one that throws or says nothing adds none. */
export function bannersFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, path: string, log: (id: string, line: string) => void): Html[] {
  return on.flatMap((c) => {
    if (!c.banner) return [];
    const b = safely(() => c.banner!(ctxOf(c), { path }), "" as const, (e) => log(c.manifest.id, `banner: ${(e as Error)?.message ?? e}`));
    return b ? [guardHtml(b, c.manifest.name, "banner", (line) => log(c.manifest.id, line)) as Html] : [];
  });
}

/** Each pack's panel for Settings (`settings`), with its name; one that throws or has nothing adds none. */
export function settingsFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void): { id: string; name: string; body: Html }[] {
  return on.flatMap((c) => {
    if (!c.settings) return [];
    const body = safely<Html | "">(() => c.settings!(ctxOf(c)), "", (e) => log(c.manifest.id, `settings: ${(e as Error)?.message ?? e}`));
    return body ? [{ id: c.manifest.id, name: c.manifest.name, body: boxed(body, c.manifest.id, c.manifest.name, "settings", (line) => log(c.manifest.id, line)) }] : [];
  });
}

/** What the packs call an actions-log entry ("actions.where"): the first that answers, one line of 120 at most. */
/** What a pack calls a kind of entry it logged ("actions.what": "Sent a Teams message"), cut to a line; undefined: none says. */
export function whatFrom(fill: Fill, kind: string): string | undefined {
  for (const w of fill("actions.what", { kind })) {
    const line = typeof w === "string" ? oneLine(w, 60) : "";
    if (line) return line;
  }
  return undefined;
}

export function whereFrom(fill: Fill, a: { kind: string; target: string }): string | undefined {
  for (const w of fill("actions.where", { kind: a.kind, target: a.target })) {
    const line = typeof w === "string" ? oneLine(w, 120) : "";
    if (line) return line;
  }
  return undefined;
}

/** A pack's dock as the frame draws it: its id (its pages are /<id>/dock…), the label and count cut to size. */
export type DockView = { id: string; label: string; count: number; hot: boolean; title?: string; /** Its key (one capital letter), when the pack asked for one no other dock has. */ key?: string };
const MAX_DOCKS = 3;

/** Capitals the page's own keys already use (src/ui/app.js.ts): B is Bino's pane; F, G, H, J, K and L move about. */
export const TAKEN_KEYS = "BFGHJKL";

/** The packs' docks (`dock`), in their order, three at most; one that throws or has no label adds none. A key goes to the first dock that asks for it. */
export function docksFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void): DockView[] {
  const out: DockView[] = [];
  for (const c of on) {
    if (!c.dock || out.length >= MAX_DOCKS) continue;
    const d = safely((): Dock | undefined => c.dock!(ctxOf(c)), undefined, (e) => log(c.manifest.id, `dock: ${(e as Error)?.message ?? e}`));
    const label = cut(d?.label, 24).replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
    if (!d || !label) continue;
    const n = typeof d.count === "number" && Number.isFinite(d.count) ? Math.max(0, Math.min(999, Math.round(d.count))) : 0;
    const title = cut(d.title, 120).trim();
    const key = typeof d.key === "string" && /^[A-Z]$/.test(d.key) && !TAKEN_KEYS.includes(d.key) && !out.some((o) => o.key === d.key) ? d.key : undefined;
    out.push({ id: c.manifest.id, label, count: n, hot: d.hot === true && n > 0, ...(title ? { title } : {}), ...(key ? { key } : {}) });
  }
  return out;
}

/** A pack's act as Bino and its card see it: checked and cut to size, bound to the pack, each call isolated. */
export type PackAct = ActSpec & {
  pack: string;
  title: string;
  button: string;
  hint?: string;
  oneClick: boolean;
  question: string;
  /** Its inputs; "" when the pack throws (the card says it can't be done here). */
  inputs(act: Record<string, string>, kept?: Record<string, string>): Html | "";
  /** Never throws: a pack that does says it didn't go through. */
  run(form: Record<string, string>, act: Record<string, string>): Promise<ActDone>;
};
const WORD = /^[a-z][a-z0-9-]{0,31}$/;
const FIELD = /^[a-z][a-z0-9_]{0,31}$/;

/** The packs' acts (`acts`): five a pack, eight fields each, twelve in all; a bad one is left out and logged. */
export function actsFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void): PackAct[] {
  const out: PackAct[] = [];
  for (const c of on) {
    if (!c.acts) continue;
    const id = c.manifest.id;
    const say = (line: string) => log(id, line);
    const kinds = safely((): ActKind[] => c.acts!(ctxOf(c)), [], (e) => say(`acts: ${(e as Error)?.message ?? e}`));
    if (!Array.isArray(kinds)) continue;
    const seen = new Set<string>();
    for (const k of kinds.slice(0, 5)) {
      if (out.length >= 12) break;
      const fields = Array.isArray(k?.fields)
        ? k.fields
            .slice(0, 8)
            .filter((f) => FIELD.test(String(f?.name)) && f.name !== "kind")
            .map((f) => ({ name: f.name, about: oneLine(f.about, 160), required: f.required === true, max: Math.max(1, Math.min(4000, Math.round(Number(f.max) || 200))), text: f.text === true }))
        : [];
      const title = oneLine(k?.title, 80);
      const when = oneLine(k?.when, 400);
      const button = oneLine(k?.button, 30);
      if (!k || !WORD.test(String(k.kind)) || seen.has(k.kind) || !title || !when || !button || !fields.length || typeof k.inputs !== "function" || typeof k.run !== "function") {
        say(`acts: ${String(k?.kind).slice(0, 40)} left out (it needs a word for its kind, a title, when, a button, fields, inputs and run)`);
        continue;
      }
      seen.add(k.kind);
      const hint = oneLine(k.hint, 120);
      out.push({
        kind: `${id}.${k.kind}`,
        app: c.manifest.name,
        pack: id,
        title,
        when,
        fields,
        button,
        ...(hint ? { hint } : {}),
        oneClick: k.oneClick === true,
        question: oneLine(k.question, 200) || `${title}?`,
        inputs: (act, kept) => safely<Html | "">(() => k.inputs(act, kept, ctxOf(c)), "", (e) => say(`acts ${k.kind}: inputs: ${(e as Error)?.message ?? e}`)) || "",
        run: async (form, act) => {
          try {
            const r = await k.run(form, act, ctxOf(c));
            if (r?.ok === true) {
              const href = typeof r.href === "string" ? safeUrl(r.href) : undefined;
              return { ok: true, done: oneLine(r.done, 200) || "Done", ...(href ? { href } : {}) };
            }
            return { ok: false, error: oneLine(r?.ok === false ? r.error : "", 300) || "It didn't go through." };
          } catch (e) {
            say(`acts ${k.kind}: run: ${(e as Error)?.message ?? e}`);
            return { ok: false, error: `It didn't go through: ${c.manifest.name} failed (Dovre's log says why).` };
          }
        },
      });
    }
  }
  return out;
}

/** A pack's lookup as Bino sees it: checked and cut to size, bound to the pack; `run` never throws. */
export type PackLookup = LookupSpec & { pack: string; run(args: Record<string, string>): Promise<{ text: string; error?: boolean }> };
export const LOOKUP_MS = 8000;
/** Lookups across all packs: each is a few lines of Bino's prompt (an instance with its apps' Ops wants ~25). */
export const MAX_PACK_LOOKUPS = 32;

/** The packs' lookups (`lookups`): five a pack, six fields each, MAX_PACK_LOOKUPS in all; a bad one, or one past the cap, is left out and logged. */
export function lookupsFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void, ms = LOOKUP_MS): PackLookup[] {
  const out: PackLookup[] = [];
  for (const c of on) {
    if (!c.lookups) continue;
    const id = c.manifest.id;
    const say = (line: string) => log(id, line);
    const kinds = safely((): LookupKind[] => c.lookups!(ctxOf(c)), [], (e) => say(`lookups: ${(e as Error)?.message ?? e}`));
    if (!Array.isArray(kinds)) continue;
    const seen = new Set<string>();
    for (const k of kinds.slice(0, 5)) {
      if (out.length >= MAX_PACK_LOOKUPS) {
        say(`lookups: ${String(k?.kind).slice(0, 40)} left out (${MAX_PACK_LOOKUPS} in all is the most)`);
        continue;
      }
      const when = oneLine(k?.when, 400);
      if (!k || !WORD.test(String(k.kind)) || seen.has(k.kind) || !when || !Array.isArray(k.fields) || typeof k.run !== "function") {
        say(`lookups: ${String(k?.kind).slice(0, 40)} left out (it needs a word for its kind, when, fields and run)`);
        continue;
      }
      seen.add(k.kind);
      const fields = k.fields
        .slice(0, 6)
        .filter((f) => FIELD.test(String(f?.name)) && f.name !== "kind")
        .map((f) => ({ name: f.name, about: oneLine(f.about, 160), required: f.required === true, max: Math.max(1, Math.min(1000, Math.round(Number(f.max) || 200))) }));
      out.push({
        kind: `${id}.${k.kind}`,
        app: c.manifest.name,
        pack: id,
        when,
        fields,
        run: async (args) => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("late")), ms)));
            const text = await Promise.race([Promise.resolve().then(() => k.run(args, ctxOf(c))), late]);
            return { text: resultOf(text) || "(nothing found)" };
          } catch (e) {
            const late = (e as Error)?.message === "late";
            say(`lookups ${k.kind}: ${late ? `no answer in ${ms / 1000} s` : ((e as Error)?.message ?? e)}`);
            return { text: late ? `${c.manifest.name} didn't answer in time.` : `${c.manifest.name} couldn't look that up (Dovre's log says why).`, error: true };
          } finally {
            clearTimeout(timer);
          }
        },
      });
    }
  }
  return out;
}

/** What the packs add to Today's briefing: numbers beside the greeting, sentences, horizon rows. */
export type Briefing = { glance: Glance[]; brief: Bit[][]; lanes: Lane[] };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** One bit of a pack's sentence, cut to size; a link's href made harmless, a tone only bad or warn. */
function bitOf(b: unknown): Bit | undefined {
  if (typeof b === "string") return b.slice(0, 200);
  if (!b || typeof b !== "object") return undefined;
  const o = b as Record<string, unknown>;
  const code = cut(o.code, 80);
  if (code) return { text: "", href: "", code };
  const text = cut(o.text, 80);
  if (!text) return undefined;
  return { text, href: safeUrl(typeof o.href === "string" ? o.href : ""), ...(o.tone === "bad" || o.tone === "warn" ? { tone: o.tone } : {}) };
}

/** One pack's `glance`, checked: two numbers at most, a label of 24 and a value of 16. */
function glanceOf(c: Pack, ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void): Glance[] {
  const g = c.glance ? safely(() => c.glance!(ctxOf(c)), undefined, (e) => log(c.manifest.id, `glance: ${(e as Error)?.message ?? e}`)) : undefined;
  if (!Array.isArray(g)) return [];
  return g.slice(0, 2).flatMap((x) => {
    const label = cut(x?.label, 24).trim();
    const value = num(x?.value) ?? cut(x?.value, 16);
    return label && value !== "" ? [{ label, value }] : [];
  });
}

/**
 * Every pack's answer to `glance`, `brief` and `lane`, cut to size: two numbers, one sentence of
 * twelve bits and one row of 200 marks each at most. A pack that throws adds nothing and is logged.
 */
export function briefingFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void): Briefing {
  const out: Briefing = { glance: [], brief: [], lanes: [] };
  const ask = <T>(c: Pack, name: string, run: () => T): T | undefined => safely(run, undefined, (e) => log(c.manifest.id, `${name}: ${(e as Error)?.message ?? e}`));
  for (const c of on) {
    out.glance.push(...glanceOf(c, ctxOf, log));
    const b = c.brief ? ask(c, "brief", () => c.brief!(ctxOf(c))) : undefined;
    if (Array.isArray(b)) {
      const sentence = b.slice(0, 12).flatMap((x) => bitOf(x) ?? []);
      if (sentence.some((x) => (typeof x === "string" ? x.trim() : true))) out.brief.push(sentence);
    }
    const l = c.lane ? ask(c, "lane", () => c.lane!(ctxOf(c))) : undefined;
    if (l && typeof l === "object" && Array.isArray(l.marks)) {
      const label = cut(l.label, 16).trim() || c.manifest.name.slice(0, 16);
      const marks = l.marks.slice(0, 200).flatMap((m) => {
        const at = num(m?.at);
        return at === undefined ? [] : [{ at, size: num(m.size), live: m.live === true, title: cut(m.title, 200) }];
      });
      out.lanes.push({ label, legend: cut(l.legend, 60) || undefined, marks });
    }
  }
  return out;
}

/** Today's cards from every pack, each within the budget; a pack that fails or is slow is named. */
export async function todayCards(on: Pack[], ctxOf: (c: Pack) => PackContext, budgetMs: number, log: (id: string, line: string) => void = () => {}): Promise<{ cards: TodayCard[]; failed: Off[] }> {
  const results = await Promise.all(on.filter((c) => c.today).map(async (c) => ({ c, r: await within(budgetMs, () => c.today!(ctxOf(c))) })));
  const cards: TodayCard[] = [];
  const failed: Off[] = [];
  for (const { c, r } of results) {
    // An answer that isn't a list is that pack's failure; a card that isn't one is left out.
    if (r.ok && Array.isArray(r.value))
      cards.push(
        ...r.value
          .filter((card) => card && typeof card === "object" && typeof card.id === "string")
          .map((card) => ({ ...card, id: `${c.manifest.id}-${card.id}`, render: boxed(card.render, c.manifest.id, c.manifest.name, `today card ${card.id}`, (line) => log(c.manifest.id, line)) })),
      );
    else failed.push({ id: c.manifest.id, name: c.manifest.name, why: r.ok ? "today didn't answer a list of cards" : r.why });
  }
  return { cards: cards.sort((a, b) => (a.order ?? 100) - (b.order ?? 100)), failed };
}

/** How a pack's refreshes and cron runs went, in this process (hosted: this isolate), for the Packs page. */
export type RefreshState = { since?: number; at?: number; ms?: number; error?: string; cronAt?: number; cronError?: string };
export type Refreshes = {
  get(id: string): RefreshState | undefined;
  started(id: string, at: number): void;
  ended(id: string, at: number, error?: string): void;
  cron(id: string, at: number, error?: string): void;
};

const why = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 300);

/**
 * `changed`: told when a refresh or cron run ends differently from the one before it (its first, or
 * failing ↔ ok, or a new error), and the app publishes "packs". Not on every end: hosted, every
 * isolate refreshes every pack, and each publish reaches every open tab, which asks again.
 */
export function refreshLog(changed: () => void = () => {}): Refreshes {
  const m = new Map<string, RefreshState>();
  const of = (id: string) => m.get(id) ?? (m.set(id, {}), m.get(id)!);
  return {
    get: (id) => m.get(id),
    started(id, at) {
      of(id).since = at;
    },
    ended(id, at, error) {
      const s = of(id);
      s.ms = s.since === undefined ? undefined : at - s.since;
      s.since = undefined;
      s.at = at;
      const news = !("error" in s) || s.error !== error;
      s.error = error;
      if (news) changed();
    },
    cron(id, at, error) {
      const s = of(id);
      const news = s.cronAt === undefined || s.cronError !== error;
      s.cronAt = at;
      s.cronError = error;
      if (news) changed();
    },
  };
}

/** `ctx.soon(ms)` (#479): the shortest wait, the one with no `ms`, the longest, and how long a pack may keep asking back to back. */
export const SOON_MIN_MS = 5_000;
export const SOON_MS = 10_000;
export const SOON_MAX_MS = 600_000;
export const SOON_CHAIN_MS = 30 * 60_000;
/** Agent turns that ended while the pack's refresh ran, held for after it: this many at most. */
const AGENT_WAITING = 20;

/** Calls every pack's refresh, one at a time per pack (a refresh still running is skipped). */
/** `maxMs`: a refresh running longer is given up and the next due() starts it again (hosted: a cancelled request's I/O never settles). */
/** `record`: where each refresh's start, end and failure go (the Packs page). */
/**
 * `soon` (`ctx.soon`, #479) is a second way to become due: once per pack (the sooner ask stands),
 * after a run in flight, and any refresh that starts answers it. `timer`: how to be woken for it
 * (local: a timeout); without one a soon is due at the next `due()` (hosted: the next request or
 * cron). `agent`: one of the pack's agent turns ended, its refresh is told once.
 */
export function refresher(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (line: string) => void, opts: { maxMs?: number; now?: () => number; record?: Refreshes; /** Packs I've hidden (Settings → Layout): not refreshed. */ skip?: (id: string) => boolean; /** After a refresh failed. */ failed?: (c: Pack, why: string) => void; /** Calls `fn` in about `ms`; answers how to call that off. */ timer?: (fn: () => void, ms: number) => () => void } = {}) {
  const clock = opts.now ?? Date.now;
  const running = new Map<string, Promise<void>>();
  const startedAt = new Map<string, number>();
  const last = new Map<string, number>();
  /** When each pack asked to be refreshed again (`soon`), and how to call its timer off. */
  const soonAt = new Map<string, number>();
  const wake = new Map<string, () => void>();
  /** Since when a pack has asked back to back; those cut off for it; those that asked since their last refresh started. */
  const chain = new Map<string, number>();
  const cut = new Set<string>();
  const asked = new Set<string>();
  /** Turns that ended while their pack's refresh ran. */
  const waiting = new Map<string, PackAgentRun[]>();
  const unsoon = (id: string) => {
    soonAt.delete(id);
    wake.get(id)?.();
    wake.delete(id);
  };
  const one = (c: Pack, o?: { asked?: boolean; soon?: boolean; agent?: PackAgentRun }): Promise<void> => {
    const id = c.manifest.id;
    if (!c.refresh) return Promise.resolve();
    const was = running.get(id);
    if (was && opts.maxMs && clock() - (startedAt.get(id) ?? 0) > opts.maxMs) {
      const s = Math.round((clock() - startedAt.get(id)!) / 1000);
      log(`pack ${id}: gave up on a refresh running ${s} s`);
      opts.record?.ended(id, clock(), `gave up after ${s} s`);
      running.delete(id);
    } else if (was) return was;
    let failed: string | undefined;
    const p = Promise.resolve()
      .then(() => c.refresh!(ctxOf(c), o?.asked ? { asked: true } : o?.agent ? { agent: o.agent } : o?.soon ? { soon: true } : undefined))
      .catch((e) => {
        failed = why(e);
        log(`pack ${id}: refresh failed: ${failed}`);
        try {
          opts.failed?.(c, failed);
        } catch {}
      })
      .finally(() => {
        if (running.get(id) !== p) return;
        running.delete(id);
        // Only a soon or a turn's end counts as the pack's own follow-up: its schedule isn't put off by them.
        if (!o?.soon && !o?.agent) last.set(id, clock());
        opts.record?.ended(id, clock(), failed);
        // It didn't ask again: whatever it was following is done.
        if (!asked.has(id)) {
          chain.delete(id);
          cut.delete(id);
        }
        const next = waiting.get(id)?.shift();
        if (next && on.includes(c)) void one(c, { agent: next });
        else waiting.delete(id);
      });
    // Any refresh that starts answers a soon asked before it.
    unsoon(id);
    asked.delete(id);
    running.set(id, p);
    startedAt.set(id, clock());
    opts.record?.started(id, clock());
    return p;
  };
  const fire = (c: Pack) => {
    const id = c.manifest.id;
    if (!soonAt.has(id)) return;
    // Switched off or hidden meanwhile: dropped.
    if (!on.includes(c) || opts.skip?.(id)) {
      unsoon(id);
      chain.delete(id);
      return;
    }
    const was = running.get(id);
    // It asked from inside this run: after it, never beside it.
    if (was) void was.then(() => fire(c));
    else void one(c, { soon: true });
  };
  return {
    one,
    /** Every pack whose refresh is due (or all, with `force`), and those that asked for one soon. */
    due(force = false, now = Date.now()): Promise<void> {
      return Promise.all(
        on
          .filter((c) => c.refresh && !opts.skip?.(c.manifest.id))
          .map((c) => {
            const id = c.manifest.id;
            if (force || now - (last.get(id) ?? 0) >= (c.manifest.everyMs ?? 300_000)) return one(c);
            return (soonAt.get(id) ?? Infinity) <= now ? one(c, { soon: true }) : undefined;
          }),
      ).then(() => undefined);
    },
    /** `ctx.soon(ms)`: this pack's refresh again in about `ms` (`{ soon: true }`), unless it has asked for too long. */
    soon(c: Pack, ms?: unknown): void {
      const id = c.manifest.id;
      if (!c.refresh || !on.includes(c)) return;
      asked.add(id);
      if (cut.has(id)) return;
      const t = clock();
      const since = chain.get(id) ?? t;
      chain.set(id, since);
      if (t - since > SOON_CHAIN_MS) {
        cut.add(id);
        unsoon(id);
        log(`pack ${id}: asked to be refreshed soon for ${Math.round(SOON_CHAIN_MS / 60_000)} min on end; no more until a refresh of it doesn't ask`);
        return;
      }
      const wait = Math.min(SOON_MAX_MS, Math.max(SOON_MIN_MS, typeof ms === "number" && Number.isFinite(ms) ? ms : SOON_MS));
      // One pending per pack: the sooner ask stands.
      if ((soonAt.get(id) ?? Infinity) <= t + wait) return;
      unsoon(id);
      soonAt.set(id, t + wait);
      const off = opts.timer?.(() => fire(c), wait);
      if (off) wake.set(id, off);
    },
    /** One of its agent turns ended: its refresh hears of it (`{ agent }`), after a run in flight. */
    agent(c: Pack, run: PackAgentRun): Promise<void> {
      const id = c.manifest.id;
      if (!c.refresh || !on.includes(c)) return Promise.resolve();
      const was = running.get(id);
      if (!was) return one(c, { agent: run });
      const q = waiting.get(id) ?? [];
      if (q.length < AGENT_WAITING) waiting.set(id, [...q, run]);
      return was;
    },
  };
}

/**
 * Starts one pack: its migrations (`Pack.migrations`, #476), then its `init`. Returns why it
 * didn't start, or nothing.
 */
export async function startPack(c: Pack, ctxOf: (c: Pack) => PackContext, log: (line: string) => void, o: { init?: boolean } = {}): Promise<string | undefined> {
  try {
    const ctx = c.migrations?.length || (c.init && o.init !== false) ? ctxOf(c) : undefined;
    if (ctx && c.migrations?.length) {
      const failed = await migratePack(c, ctx.db, { log });
      if (failed) return `didn't start: ${failed}`;
    }
    if (ctx && c.init && o.init !== false) await c.init(ctx);
    return undefined;
  } catch (e) {
    return `didn't start: ${(e as Error)?.message ?? e}`;
  }
}

/**
 * Starts every pack, each after what it requires; one whose migrations fail or whose init throws
 * is taken off (`on` shrinks) and named in `off`, and so is what requires it, unstarted.
 * `init: false`: migrations only (a pack session and `packApp`, which never called init).
 */
export async function initAll(active: Active, ctxOf: (c: Pack) => PackContext, log: (line: string) => void, o: { init?: boolean } = {}): Promise<void> {
  for (const c of [...active.on]) {
    if (!active.on.includes(c)) continue;
    const why = await startPack(c, ctxOf, log, o);
    if (!why) continue;
    log(`pack ${c.manifest.id}: ${why}`);
    active.on.splice(active.on.indexOf(c), 1);
    active.off.push({ id: c.manifest.id, name: c.manifest.name, why, manifest: c.manifest });
    settleRequires(active);
  }
}

/** A hook that answers a list from memory: each pack's items in turn; a throw is logged and leaves none, and so does an answer that isn't a list. */
function listsFrom<T>(on: Pack[], hook: string, call: (c: Pack) => (() => T[]) | undefined, log: (id: string, line: string) => void): { pack: Pack; item: T }[] {
  return on.flatMap((c) => {
    const run = call(c);
    const got = run ? safely(run, [], (e) => log(c.manifest.id, `${hook}: ${(e as Error)?.message ?? e}`)) : [];
    return Array.isArray(got) ? got.map((item) => ({ pack: c, item })) : [];
  });
}

/** The packs' menu entries (`nav`). */
export function navFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void): NavItem[] {
  return listsFrom(on, "nav", (c) => c.nav && (() => c.nav!(ctxOf(c))), log).map((x) => x.item);
}

/** The packs' events for Today's feed (`feed`), each with its pack: packFeedOf (src/home/feed.ts) checks them. */
export function feedFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void): { pack: PackManifest; item: unknown }[] {
  return listsFrom<unknown>(on, "feed", (c) => c.feed && (() => c.feed!(ctxOf(c))), log).map((x) => ({ pack: x.pack.manifest, item: x.item }));
}

/** The packs' pages for search (`pages`). */
export function pagesFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void) {
  return listsFrom(on, "pages", (c) => c.pages && (() => c.pages!(ctxOf(c))), log).map((x) => x.item);
}

/** A row of search's, as the packs' finds become one (src/search/search.ts Row). */
export type FindRow = { title: string; sub?: string; href: string; icon: string; also: string[]; out: boolean };

/**
 * The packs' rows for search (`finds`): under "In your apps" named after the pack, or in one of
 * search's own groups by `kind`. 500 a pack; an href that isn't a path here or http(s) is dropped.
 */
export function findsFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void): { apps: FindRow[]; agents: FindRow[]; code: FindRow[]; actions: FindRow[] } {
  const out = { apps: [] as FindRow[], agents: [] as FindRow[], code: [] as FindRow[], actions: [] as FindRow[] };
  for (const c of on) {
    if (!c.finds) continue;
    const got = safely(() => c.finds!(ctxOf(c)), [], (e) => log(c.manifest.id, `finds: ${(e as Error)?.message ?? e}`));
    if (!Array.isArray(got)) continue;
    for (const f of got.slice(0, 500)) {
      if (!f || typeof f.title !== "string" || typeof f.href !== "string" || safeUrl(f.href) === "#") continue;
      const kind = f.kind === "agents" || f.kind === "code" || f.kind === "actions" ? f.kind : undefined;
      const sub = kind ? f.sub : [c.manifest.name, f.sub].filter(Boolean).join(" · ");
      out[kind ?? "apps"].push({ title: f.title.slice(0, 200), sub: typeof sub === "string" ? sub.slice(0, 200) : undefined, href: safeUrl(f.href), icon: (kind && typeof f.icon === "string" && [...f.icon].slice(0, 2).join("")) || "◇", also: (Array.isArray(f.also) ? f.also : []).slice(0, 10).map((a) => String(a).slice(0, 100)), out: /^https?:/.test(f.href) });
    }
  }
  return out;
}

/** The packs' kinds of reference (`refs`: a ticket key…), for links in My list and deploys. */
export function refsFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void) {
  return listsFrom(on, "refs", (c) => c.refs && (() => c.refs!(ctxOf(c))), log).map((x) => x.item);
}

/** How long core waits for one pack's `orient` call before moving on. */
export const ORIENT_MS = 3000;

export type PackOrientHandle = {
  pack: string;
  name: string;
  map?: () => Promise<string[]>;
  brief?: (repo: string) => Promise<string | undefined>;
  next?: (filter: { repo?: string; area?: string }) => Promise<string[]>;
};

const orientLines = (v: unknown, say: (line: string) => void, what: string): string[] => {
  if (!Array.isArray(v)) {
    if (v !== undefined && v !== null) say(`orient.${what}: expected a list of lines`);
    return [];
  }
  return v.slice(0, 50).flatMap((x) => {
    const line = oneLine(x, 400);
    return line ? [line] : [];
  });
};

/**
 * The packs' orientation context (`Pack.orient`, API 2.11): non-private packs only, isolated
 * and time-boxed, invalid shapes logged and dropped.
 */
export function orientFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void, ms = ORIENT_MS): PackOrientHandle[] {
  const out: PackOrientHandle[] = [];
  for (const c of on) {
    if (!c.orient || c.manifest.private) continue;
    const id = c.manifest.id;
    const say = (line: string) => log(id, line);
    const o = safely((): PackOrient | undefined => c.orient!(ctxOf(c)), undefined, (e) => say(`orient: ${(e as Error)?.message ?? e}`));
    if (!o || typeof o !== "object" || Array.isArray(o)) {
      if (o !== undefined) say("orient: expected an object");
      continue;
    }
    const call = async <T>(what: string, fn: () => Promise<T> | T): Promise<{ ok: true; value: T } | { ok: false }> => {
      const r = await within(ms, fn);
      if (!r.ok) {
        say(`orient.${what}: ${r.why}`);
        return { ok: false };
      }
      return { ok: true, value: r.value };
    };
    const handle: PackOrientHandle = { pack: id, name: c.manifest.name };
    if (typeof o.map === "function") {
      const fn = o.map;
      handle.map = async () => {
        const r = await call("map", () => fn());
        return r.ok ? orientLines(r.value, say, "map") : [];
      };
    }
    if (typeof o.brief === "function") {
      const fn = o.brief;
      handle.brief = async (repo: string) => {
        const r = await call("brief", () => fn(repo));
        if (!r.ok) return undefined;
        if (r.value === undefined || r.value === null) return undefined;
        if (typeof r.value !== "string") {
          say("orient.brief: expected text");
          return undefined;
        }
        const s = r.value.trim();
        return s ? s.slice(0, 4000) : undefined;
      };
    }
    if (typeof o.next === "function") {
      const fn = o.next;
      handle.next = async (filter: { repo?: string; area?: string }) => {
        const r = await call("next", () => fn(filter));
        return r.ok ? orientLines(r.value, say, "next") : [];
      };
    }
    if (handle.map || handle.brief || handle.next) out.push(handle);
  }
  return out;
}

/**
 * What each pack says Bino may know (`bino`). A pack that says nothing gets what it already shows
 * on Today (defaultBinoOf), unless it's private. Packs that speak for themselves come first.
 * `own`: Dovre's own packs, said apart from my apps.
 */
export function binoFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void, own: (id: string) => boolean | undefined = () => undefined) {
  const tried = <T,>(c: Pack, hook: string, f: () => T, none: T): T => safely(f, none, (e) => log(c.manifest.id, `${hook}: ${(e as Error)?.message ?? e}`));
  const said: { name: string; own?: boolean; text: unknown }[] = [];
  const told: typeof said = [];
  for (const c of on) {
    const ctx = ctxOf(c);
    if (c.bino) said.push({ name: c.manifest.name, own: own(c.manifest.id), text: tried(c, "bino", () => c.bino!(ctx), "") });
    else if (!c.manifest.private) {
      const pulse = c.pulse;
      const text = defaultBinoOf({
        glance: c.glance ? tried(c, "glance", () => c.glance!(ctx), []) : [],
        needs: c.needs ? needsSeen(tried(c, "needs", () => c.needs!(ctx), [])) : [],
        pulse: pulse ? tried(c, "pulse", () => pulse.call(c, ctx), undefined) : undefined,
        feed: c.feed ? tried(c, "feed", () => c.feed!(ctx), []) : [],
      });
      told.push({ name: c.manifest.name, own: own(c.manifest.id), text });
    }
  }
  return appsOf([...said, ...told]);
}

/**
 * The packs as Bino's pages know them: each one's paths, and what it says a page of its is
 * (`about`), asked when Bino is opened from that page; a throw is logged and says nothing.
 */
export function aboutFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, log: (id: string, line: string) => void, own: (id: string) => boolean | undefined = () => undefined) {
  return on.map((c) => ({
    id: c.manifest.id,
    name: c.manifest.name,
    paths: c.manifest.paths,
    own: own(c.manifest.id),
    private: c.manifest.private === true,
    about: c.about
      ? async (path: string) => {
          try {
            return await c.about!(ctxOf(c), path);
          } catch (e) {
            log(c.manifest.id, `about: ${(e as Error)?.message ?? e}`);
            return undefined;
          }
        }
      : undefined,
    needs: c.needs ? () => needsSeen(safely(() => c.needs!(ctxOf(c)), [], (e) => log(c.manifest.id, `needs: ${(e as Error)?.message ?? e}`))) : undefined,
  }));
}

/** A pack's `frames` entry as a CSP source: an `https://` origin, or `http://localhost:<port>` / `http://127.0.0.1:<port>` (no path, user or wildcard); else undefined. */
export function frameOrigin(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.length > 300) return undefined;
  try {
    const u = new URL(raw);
    if (u.username || u.password || !/^[a-z0-9.-]+(:\d+)?$/i.test(u.host)) return undefined;
    // http only for this machine on a port of its own (a build served apart from Dovre, #166).
    if (u.protocol === "http:" ? !/^(localhost|127\.0\.0\.1)$/.test(u.hostname) || !u.port : u.protocol !== "https:") return undefined;
    return u.origin;
  } catch {
    return undefined;
  }
}

/** The origins the pack whose page this is may frame there (`frames`): checked (frameOrigin), 20 at most. */
export function framesFrom(on: Pack[], ctxOf: (c: Pack) => PackContext, path: string, log: (id: string, line: string) => void): string[] {
  const m = /^\/([a-z][a-z0-9-]*)(\/|$)/.exec(path);
  const p = m && on.find((x) => x.manifest.id === m[1] && !!x.frames);
  if (!p) return [];
  const got = safely<unknown>(() => p.frames!(ctxOf(p)), [], (e) => log(p.manifest.id, `frames: ${(e as Error)?.message ?? e}`));
  return Array.isArray(got) ? [...new Set(got.map(frameOrigin).filter((o): o is string => !!o))].slice(0, 20) : [];
}

/** What a pack shares under a name (`shares`), by its own name only: a pack's own share (#478) is any string, so never what an object inherits. */
export function shareOf(c: Pack, ctxOf: (c: Pack) => PackContext, name: string, log: (id: string, line: string) => void): unknown {
  if (!c.shares) return undefined;
  return safely<unknown>(() => {
    const all: Record<string, unknown> = c.shares!(ctxOf(c));
    return Object.hasOwn(all, name) ? all[name] : undefined;
  }, undefined, (e) => log(c.manifest.id, `shares: ${(e as Error)?.message ?? e}`));
}

/** What the first of these packs sharing it shares under a name: core reads packs' contracts by name, never their ids. */
export function sharedFrom<K extends keyof PackShares>(on: Pack[], ctxOf: (c: Pack) => PackContext, name: K, log: (id: string, line: string) => void): PackShares[K] | undefined {
  for (const c of on) {
    const one = shareOf(c, ctxOf, name, log);
    if (one) return one as PackShares[K];
  }
  return undefined;
}

/**
 * What a pack gives Bino and agents (#262), as /packs says it: its context (its own lines, what it
 * shows on Today, or only its name when private), what it says of its pages, its lookups, proposals and tools.
 */
export function binoOf(c: Pack): string {
  if (c.manifest.private) return `only its name: private${c.lookups ? " · lookups" : ""}${c.acts ? " · proposes acts" : ""}${c.tools ? " · tools for agents" : ""}`;
  const context = c.bino ? "its own lines" : c.glance || c.needs || c.pulse || c.feed ? "what it shows on Today" : "nothing";
  const pages = c.about ? "what its pages are" : c.routes ? "its pages by name only" : "";
  return [`context: ${context}`, pages, c.lookups ? "lookups" : "", c.acts ? "proposes acts" : "", c.tools ? "tools for agents" : ""].filter(Boolean).join(" · ");
}
