/** Settings (what's here, the panes, notifications, keys, writes, ingest tokens) and the Packs page (switch, update, add, a pack's settings and keys). */
import { logAction } from "../actions/deploys.ts";
import { TOOLS_HARNESSES, type ToolsHarness } from "../agents/mcpsetup.ts";
import { type Config, configFromForm, saveConfig } from "../config.ts";
import { type App, type AppEnv, fixedKeys } from "../env.ts";
import { type Frame, html, tabsOf } from "../html.ts";
import { DEFAULT_KEYS, KEY_GROUPS } from "../keys.ts";
import { type Layout, layoutFromForm } from "../layout.ts";
import { policyOf, RING_KINDS } from "../notify.ts";
import { listSubscriptions, NO_VAPID, removeSubscription, saveSubscription, sendPush, subscriptionInput, vapidOf } from "../push.ts";
import { noCodeHost } from "../onboarding.ts";
import { createToken, listTokens, revokeToken, sourceOk, tokensPanel } from "../packs/ingest.ts";
import { createMcpToken, listMcpTokens, type McpScopeName, nameOk, revokeMcpToken, scopeOk } from "../mcp-tokens.ts";
import { fillsOf, missingWhy, settingsFrom, settleRequires, startPack } from "../packs/registry.ts";
import type { Pack, PackManifest } from "../packs/types.ts";
import { callsPanels } from "../pages/calls.ts";
import { CORE_CARDS, packPlace } from "../pages/home.ts";
import { keysPanel } from "../pages/keys.ts";
import { layoutPanel, type LayoutView, LOOK_KEYS, lookPanel, statsRange } from "../pages/layout.ts";
import { aiAskOf, grantOf } from "../packs/ai.ts";
import { aiPanel, manifestPanel, manifestSettings, packsPage, settingState } from "../pages/packs.ts";
import { wholeIn } from "../packs/env.ts";
import { sentPanels, type SentView } from "../pages/sent.ts";
import { agentToolsPanel, type AgentToolsView, appPanel, type AreaId, AREAS, changeLabel, codeHostPanel, changeTo, edgePath, isArea, longTurnPanel, mcpTokensPanel, notifyPanels, type PackSettings, packsList, sessionSettings, type SettingRow, settingRows, settingsArea, settingsHome, type SettingsNotes, setupLines, setupPanel, workPanel } from "../pages/settings.ts";
import { speedPanels } from "../pages/speed.ts";
import { statOffers } from "../pages/stats.ts";
import { writesPanel } from "../pages/writes.ts";
import { quietOf } from "../quiet.ts";
import { CATALOG } from "../sent.ts";
import { removeDevVar, upsertDevVar } from "../setup.ts";
import { listRepos } from "../sources/claude.ts";
import { strictOrigin } from "../strict.ts";
import { found } from "../tools.ts";
import { type Html, Notice, Panel } from "../ui/kit.ts";
import { currentViewer } from "../viewer.ts";
import { writeKinds } from "../writes.ts";
import type { Context } from "hono";
import { addPack, hostedAdds } from "./addpack.ts";
import type { AppScope } from "./scope.ts";

/** What changing one setting by itself came to (#185): what it was and is, or why not (`ask`: it loosens a guard, so it's asked again). */
export type Changed = { ok: true; label: string; was: string; now: string; /** "Theme: As the system → Ember (warm dark)". */ text: string; href: string } | { ok: false; why: string; href?: string; ask?: boolean };
/** Every setting as it is now, and one of them changed through its own route. */
export type SettingsApi = {
  rows(): Promise<SettingRow[]>;
  /** `from`: the request it was pressed in (its cookies and origin go with the post). `by`: who proposed it, for the log. `twice`: asked again already. */
  change(from: Request, id: string, to: string, by: string, o?: { twice?: boolean; env?: unknown; ctx?: unknown }): Promise<Changed>;
};
const apis = new WeakMap<App, SettingsApi>();
/** A built app's settings, for tests. */
export const settingsOf = (app: App) => apis.get(app);

export function settingsRoutes(app: App, s: Pick<AppScope, "packThemes" | "publicOrigin" | "refreshes" | "env" | "deps" | "hosted" | "packs" | "ctxOf" | "packLog" | "shown" | "layout" | "onboarding" | "noForge" | "page" | "noStore" | "setupOf" | "setupLeft" | "speed" | "ghe" | "forge" | "clicks" | "aiStore" | "aiAsk" | "keyPrefs" | "openUrl" | "held" | "hidden" | "packIds" | "envSeen" | "bindingsSeen" | "packCards" | "packRings" | "packStats" | "runPackRefresh" | "instanceRepo" | "opening" | "releases" | "packsGet">) {
  const { packThemes, publicOrigin, refreshes, env, deps, hosted, packs, ctxOf, packLog, shown, layout, onboarding, page, noStore, setupOf, setupLeft, speed, ghe, forge, clicks, aiStore, aiAsk, keyPrefs, openUrl, held, hidden, packIds, envSeen, bindingsSeen, packCards, packRings, packStats, runPackRefresh, instanceRepo, opening, releases, packsGet } = s;
  // ── Settings: what's here, the panes (src/config.ts), notifications ──
  let saved = false;
  /** Set when a save restarts Dovre: when this server started, so the page knows when the next one is up. */
  let restarting: number | undefined;
  let settingsBad: string[] | undefined;
  const startedAt = deps.info?.startedAt ?? Date.now();
  /** The posts `change` sends: who proposed the change, and whether its route logged it. */
  const proposed = new WeakMap<Request, { by: string; logged?: boolean }>();
  /** A settings change in the log (#185): Writes and a pack's switch whoever made it, the rest only when it was proposed (`change`). */
  const logSetting = async (c: Context, id: string, detail: string) => {
    const from = proposed.get(c.req.raw);
    if (from) from.logged = true;
    await logAction(env.DB, { kind: "settings.change", target: id, detail: (from ? `${detail} · proposed by ${from.by}` : detail).slice(0, 300), ok: true }).catch(() => {});
  };
  /** The packs switched on or off since `was` (Layout's list, a reset, a pack's own switch). */
  const logSwitches = async (c: Context, was: string[]) => {
    const now = layout.get().packsOff ?? [];
    for (const id of new Set([...was, ...now])) if (was.includes(id) !== now.includes(id)) await logSetting(c, `pack.${id}`, now.includes(id) ? "On → Off" : "Off → On");
  };
  const setupNow = (login: string) =>
    setupLines({
      ghe: { host: env.GHE_HOST, org: env.GHE_ORG, login },
      claude: found.paths?.claude,
      omp: found.paths?.omp,
      copilot: found.copilot,
      copilotCli: found.paths?.copilot,
      edge: edgePath(),
      codeDir: env.CODE_DIR,
      repos: listRepos(env.CODE_DIR).length,
      publicOrigin,
    });
  const restartSoon = () => {
    if (!deps.restart) return false;
    restarting = startedAt;
    setTimeout(() => deps.restart?.(), 300);
    return true;
  };
  /** Kept, then (under the supervisor) Dovre starts again with it. */
  const keep = async (config: Config) => {
    await saveConfig(env.DB, config);
    deps.config!.stored = config;
    return restartSoon();
  };
  /** What the Work form shows: what Settings keeps, and what .dev.vars or the environment fixes. */
  /** Where code lives (#421), as Settings → Work shows it. */
  const codeHostNow = () => ({ forge: forge.name, none: noCodeHost(onboarding.get()), restart: deps.config?.codeHostRestart });
  const panesView = () => {
    if (!deps.config) return undefined;
    const fixed = fixedKeys();
    const e = env as unknown as Record<string, string | undefined>;
    const values: Record<string, string | undefined> = { ...deps.config.stored, CODE_DIR: deps.config.stored.CODE_DIR ?? env.CODE_DIR };
    for (const k of fixed) values[k] = e[k];
    return { values, fixed };
  };
  /** Settings → Layout: what can be arranged here, and where it is now. */
  const layoutView = async (frame: Frame): Promise<LayoutView> => {
    const l = layout.get();
    const packNow = shown().length ? (await packCards()).cards : [];
    const packLabel = (id: string) => {
      const pack = packs.on.find((c) => id.startsWith(`${c.manifest.id}-`));
      if (!pack) return id;
      const n = packNow.filter((x) => x.id.startsWith(`${pack.manifest.id}-`)).length;
      return n > 1 ? `${pack.manifest.name} · ${id.slice(pack.manifest.id.length + 1)}` : pack.manifest.name;
    };
    const none = s.noForge();
    const placed = (id: string, col: "left" | "right", order: number) => ({ col: l.cards?.[id]?.col ?? col, order: l.cards?.[id]?.order ?? order });
    return {
      layout: l,
      pages: frame.nav.filter((p) => p.href !== "/" && p.place !== "action").map((p) => ({ href: p.href, title: p.title })),
      tabs: tabsOf(frame.nav).map((p) => p.href).filter((h) => h !== "/"),
      cards: [
        ...CORE_CARDS.filter((c) => (none ? c.id !== "prs" && c.id !== "ship" : c.id !== "apps" && c.id !== "since")).map((c) => ({ id: c.id, label: c.label, ...placed(c.id, c.col, c.order) })),
        ...packNow.map((c) => { const at = packPlace(c, { own: (packs.core ?? []).some((p) => c.id.startsWith(`${p}-`)), noForge: none }); return { id: c.id, label: packLabel(c.id), ...placed(c.id, at.col, at.order) }; }),
      ],
      feeds: feedPacks(),
      packs: packs.on.map((c) => ({ id: c.manifest.id, name: c.manifest.name })),
      opener: !!openUrl,
      stats: statOffers(packStats()).map((o, i) => ({ id: o.id, label: o.label, from: o.from, show: l.stats?.[o.id]?.show ?? true, order: l.stats?.[o.id]?.order ?? (i + 1) * 10 })),
    };
  };
  const feedPacks = () => packs.on.filter((c) => c.feed).map((c) => ({ id: c.manifest.id, name: c.manifest.name }));
  /**
   * Layout's whole form (part "layout") as it is now, with `o` put in and `more`'s fields in place
   * of its own: what a write of one of Layout's settings posts. Today's cards, Stats' panels and the
   * phone's tabs the form leaves out keep their place, so it carries only the range, the links, the
   * feed's sources and the packs on.
   */
  const layoutForm = (o: { statsWeeks?: string; feedOff?: string[] } = {}, more: [string, string][] = []): [string, string][] => {
    const l = layout.get();
    const feedOff = o.feedOff ?? l.feedOff ?? [];
    const over = new Set(more.map(([k]) => k));
    const base: [string, string][] = [
      ["part", "layout"],
      ["statsWeeks", o.statsWeeks ?? statsRange(l)],
      ...(l.links ? [["links", l.links] as [string, string]] : []),
      ...feedPacks().filter((f) => !feedOff.includes(f.id)).map((f): [string, string] => ["feed", f.id]),
      ...packs.on.filter((c) => !l.packsOff?.includes(c.manifest.id)).map((c): [string, string] => ["pack", c.manifest.id]),
    ];
    return [...base.filter(([k]) => !over.has(k)), ...more];
  };
  /** Look's keys of a Layout (`look`), or the rest. */
  const partOf = (l: Layout, look: boolean) => Object.fromEntries(Object.entries(l).filter(([k]) => (LOOK_KEYS as string[]).includes(k) === look)) as Layout;
  // Look and Layout each post their `part`; the other part stays as it was. No part: the whole of it.
  app.post("/settings/layout", async (c) => {
    const { frame } = await page();
    const v = await layoutView(frame);
    const form = await c.req.parseBody({ all: true });
    const next = layoutFromForm(form, { hrefs: v.pages.map((p) => p.href), cards: v.cards.map((x) => x.id), feeds: v.feeds.map((f) => f.id), packs: v.packs.map((x) => x.id), stats: v.stats.map((x) => x.id) });
    // Cards not drawn and stats not offered just now (a pack hidden or slow) keep where I put them.
    const part = form.part;
    const wasOff = layout.get().packsOff ?? [];
    // A form without the tabs (one of Layout's settings changed by itself, #185) leaves them as they are.
    const tabsSent = ["tab1", "tab2", "tab3"].some((k) => k in form);
    await layout.update((l) => {
      const { tabs, ...rest } = next;
      const keep = tabsSent ? tabs : l.tabs;
      const whole: Layout = { ...rest, ...(keep ? { tabs: keep } : {}), cards: { ...l.cards, ...next.cards }, stats: { ...l.stats, ...next.stats } };
      return part === "look" ? { ...partOf(l, false), ...partOf(next, true) } : part === "layout" ? { ...partOf(l, true), ...partOf(whole, false) } : whole;
    });
    await logSwitches(c, wasOff);
    saved = true;
    deps.hub?.publish(["snapshot", "packs"]);
    return c.redirect(part === "look" ? "/settings/look" : "/settings/layout", 303);
  });
  app.post("/settings/layout/reset", async (c) => {
    const part = (await c.req.parseBody()).part;
    const wasOff = layout.get().packsOff ?? [];
    if (part === "look" || part === "layout") await layout.update((l) => partOf(l, part === "layout"));
    else await layout.reset();
    await logSwitches(c, wasOff);
    saved = true;
    deps.hub?.publish(["snapshot", "packs"]);
    return c.redirect(part === "look" ? "/settings/look" : "/settings/layout", 303);
  });
  app.get("/packs", async (c) => {
    const { frame } = await page();
    const local = hosted ? undefined : deps.packs?.copies;
    const copies = local?.get();
    const reading = releases?.refresh();
    if (reading)
      try {
        c.executionCtx.waitUntil(reading);
      } catch {}
    const here = packIds();
    const toAdd = local ? { packs: local.listed().filter((p) => !here.includes(p.id)), into: local.target() } : releases?.get() ? { packs: await hostedAdds(s, releases.get()!.listed), into: instanceRepo() ?? undefined } : undefined;
    const setups = new Map(packs.on.flatMap((x) => (setupOf(x) ? [[x.manifest.id, setupLeft(x).length > 0] as const] : [])));
    return c.html(packsPage(frame, { forge: forge.name, setups, on: packs.on, off: packs.off, env: packs.env, alsoReads: envSeen.of, bindingsAsked: bindingsSeen.of, fills: (p) => fillsOf(p, ctxOf, (id, line) => packLog(id)(line)), keys: packs.keys?.state, hosted, refreshes, core: packs.core, copies, releases: releases?.get(), canRestart: !!deps.restart, hidden: layout.get().packsOff ?? [], held: held(), toAdd }));
  });
  /** A pack's one switch (#271): on or off here, the same as Settings → Layout's list. No restart. */
  app.post("/packs/:id/switch", strictOrigin, async (c) => {
    const id = c.req.param("id");
    if (!packs.on.some((p) => p.manifest.id === id)) return c.notFound();
    const on = (await c.req.parseBody()).on === "1";
    const wasOff = layout.get().packsOff ?? [];
    await layout.update((l) => {
      const was = l.packsOff ?? [];
      return { ...l, packsOff: on ? was.filter((x) => x !== id) : [...new Set([...was, id])] };
    });
    await logSwitches(c, wasOff);
    deps.hub?.publish(["snapshot", "packs"]);
    return c.redirect(`/packs#pack-${encodeURIComponent(id)}`, 303);
  });
  app.post("/packs/:id/update", strictOrigin, async (c) => {
    const copies = deps.packs?.copies;
    if (hosted || !copies) return c.notFound();
    const id = c.req.param("id");
    const r = copies.update(id, (ok, detail) => void logAction(env.DB, { kind: "packs.update", target: id, detail, ok }).catch(() => {}));
    if (!r.ok) await logAction(env.DB, { kind: "packs.update", target: id, ok: false, error: r.why }).catch(() => {});
    deps.hub?.publish(["packs"]);
    return c.redirect(`/packs#pack-${encodeURIComponent(id)}`, 303);
  });
  /** Add (#88): a pack from dovre-packs this instance doesn't list; locally a job on the copies, hosted a PR on the instance repo. */
  app.post("/packs/:id/add", strictOrigin, async (c) => {
    const id = c.req.param("id");
    if (packIds().includes(id)) return c.redirect(`/packs#pack-${encodeURIComponent(id)}`, 303);
    const r = await addPack(s, id, {
      waitUntil: (p) => {
        try {
          c.executionCtx.waitUntil(p);
        } catch {}
      },
      publish: () => deps.hub?.publish(["packs"]),
    });
    if (!r.ok && r.missing) return c.notFound();
    deps.hub?.publish(["packs"]);
    return c.redirect(`/packs#add-${encodeURIComponent(id)}`, 303);
  });
  /** After its settings changed: off for a required one missing (or unread), on (and started) once they're all there. */
  const settleSettings = async (id: string) => {
    const onPack = packs.on.find((x) => x.manifest.id === id);
    const offEntry = packs.off.find((x) => x.id === id);
    const manifest = onPack?.manifest ?? offEntry?.manifest;
    if (!manifest) return;
    const missing = manifestSettings(manifest).find((s) => s.required && !packs.env[s.key]?.trim());
    const why = missing && missingWhy(missing.key, packs.keys?.unread());
    if (onPack && why) {
      packs.on.splice(packs.on.indexOf(onPack), 1);
      packs.off.push({ id, name: manifest.name, why, manifest, pack: onPack });
      settleRequires(packs);
    } else if (offEntry?.pack && !offEntry.needs && !why) {
      const p = offEntry.pack;
      packs.off.splice(packs.off.indexOf(offEntry), 1);
      packs.on.push(p);
      // It, and what was off only for want of it (#326), start in order: each after what it requires.
      const starting = [p, ...settleRequires(packs)];
      for (const q of [...packs.on]) {
        if (!starting.includes(q) || !packs.on.includes(q)) continue;
        const failed = await startPack(q, ctxOf, (l) => console.log(l));
        if (failed) {
          packs.on.splice(packs.on.indexOf(q), 1);
          packs.off.push({ id: q.manifest.id, name: q.manifest.name, why: failed, manifest: q.manifest });
          settleRequires(packs);
        }
      }
      for (const q of starting) if (packs.on.includes(q)) void runPackRefresh.one(q);
    } else if (offEntry && why) {
      offEntry.why = why;
      // Off for its settings now, not only for a pack it requires: it waits for them first.
      delete offEntry.needs;
    } else if (onPack) {
      void runPackRefresh.one(onPack);
    }
  };
  app.post("/packs/:id/settings", strictOrigin, async (c) => {
    if (hosted) return c.notFound();
    const id = c.req.param("id");
    const manifest = packs.on.find((x) => x.manifest.id === id)?.manifest ?? packs.off.find((x) => x.id === id)?.manifest;
    const settings = manifestSettings(manifest);
    if (!manifest || !settings.length) return c.notFound();
    const body = await c.req.parseBody();
    const keys = packs.keys;
    for (const s of settings) {
      const val = body[s.key];
      const raw = typeof val === "string" ? val.replace(/[\r\n]+/g, " ").trim().slice(0, 2000) : "";
      // A setting with choices keeps only one of them (API 1.15); anything else leaves it as it was.
      if (s.choices && raw && !s.choices.some((x) => x.value === raw)) continue;
      // A number keeps only a whole one within its bounds (API 2.5).
      if (s.kind === "number" && raw && !wholeIn(s, raw)) continue;
      if (s.secret) {
        // A reference is kept and read; a pasted key goes to the Keychain on a Mac (#416).
        if (body[`clear.${s.key}`] === "1") {
          if (keys) await keys.clear(s.key);
          else {
            delete packs.env[s.key];
            if (packs.varsFile) removeDevVar(packs.varsFile, s.key);
          }
        } else if (raw) {
          if (keys) await keys.save(s.key, raw);
          else {
            packs.env[s.key] = raw;
            if (packs.varsFile) upsertDevVar(packs.varsFile, s.key, raw);
          }
        }
      } else if (raw) {
        packs.env[s.key] = raw;
        if (packs.varsFile) upsertDevVar(packs.varsFile, s.key, raw);
      } else {
        delete packs.env[s.key];
        if (packs.varsFile) removeDevVar(packs.varsFile, s.key);
      }
    }
    await settleSettings(id);
    saved = true;
    deps.hub?.publish([id, "packs", "snapshot"]);
    return c.redirect(`/settings/packs/${encodeURIComponent(id)}`, 303);
  });
  // Read again (#416): its keys from their stores, then on or off as they came back.
  app.post("/packs/:id/keys", strictOrigin, async (c) => {
    const id = c.req.param("id");
    const manifest = packs.on.find((x) => x.manifest.id === id)?.manifest ?? packs.off.find((x) => x.id === id)?.manifest;
    const secret = manifestSettings(manifest).filter((s) => s.secret && packs.keys?.state(s.key));
    if (!packs.keys || !secret.length) return c.notFound();
    await packs.keys.read(secret.map((s) => s.key));
    await settleSettings(id);
    deps.hub?.publish([id, "packs", "snapshot"]);
    return c.redirect(`/settings/packs/${encodeURIComponent(id)}`, 303);
  });

  /** A pack's own Settings panel, with core's ingest tokens when it takes ingest (dovre#109). */
  const ownPanel = async (p: Pack, made?: { pack: string; source: string; token: string }): Promise<Html | undefined> => {
    const id = p.manifest.id;
    const mine = settingsFrom([p], ctxOf, (pid, line) => packLog(pid)(line))[0]?.body;
    if (!p.ingest) return mine;
    const tokens = tokensPanel(p, await listTokens(env.DB, id).catch(() => []), { hosted, made: made?.pack === id ? made : undefined });
    return html`${mine ?? ""}${tokens}`;
  };
  /** The packs with settings: their manifest's, their own panel, or ingest tokens. Off ones too: one may be off for want of a setting. */
  const packSettings = (): PackSettings[] => {
    const set = (m: PackManifest | undefined) => manifestSettings(m).map((x) => settingState(x, packs.env));
    // A pack's own panel counts when it draws something (an empty answer or a throw: none).
    const own = new Set(settingsFrom(shown(), ctxOf, (id, line) => packLog(id)(line)).map((x) => x.id));
    return [
      ...shown().map((p) => ({ id: p.manifest.id, name: p.manifest.name, on: true, settings: set(p.manifest), panel: own.has(p.manifest.id) || !!p.ingest || !!aiAskOf(p.manifest) })),
      ...packs.on.filter((p) => hidden(p.manifest.id)).map((p) => ({ id: p.manifest.id, name: p.manifest.name, on: false, settings: set(p.manifest), panel: false })),
      ...packs.off.map((o) => ({ id: o.id, name: o.name, on: false, settings: set(o.manifest), panel: false })),
    ].filter((k) => k.settings.length || k.panel);
  };
  /** The areas this instance has: Agents only on a machine. Work everywhere (where code lives, #421); its config form only where Settings keeps config. */
  const settingsAreas = (): AreaId[] =>
    AREAS.map((a) => a.id).filter((id) => (id === "work" ? true : id === "agents" ? (!hosted && !deps.session) || !!deps.notify || settingsFrom(shown().filter((p) => p.manifest.id === "agents"), ctxOf, () => {}).length > 0 : id === "packs" ? packSettings().length > 0 : true));
  /** Every setting as it is now, to find and to mark what was changed. */
  const rowsNow = async (frame: Frame) => {
    await deps.notify?.fresh?.();
    const v = panesView();
    return settingRows({
      layout: layout.get(),
      themes: packThemes(),
      policy: deps.notify?.policy() ?? policyOf(undefined),
      notifier: !!deps.notify,
      rings: packRings,
      writes: { chosen: await clicks.get().catch(() => new Map()), kinds: writeKinds(packs.on) },
      keys: frame.keys ?? DEFAULT_KEYS,
      panes: v && deps.config ? { ...v, stored: deps.config.stored as Record<string, string | undefined> } : undefined,
      packs: packSettings(),
      switches: packs.on.map((p) => ({ id: p.manifest.id, name: p.manifest.name })),
      agents: !hosted && deps.agentTools ? deps.agentTools.view().rows : undefined,
      setup: (await deps.setup?.()) ?? setupNow(frame.operator),
      canRestart: !!deps.restart,
      codeHost: codeHostNow(),
      feeds: feedPacks(),
      layoutForm,
    });
  };
  /** Saved, starting again, or refused: shown once, on the next Settings page. */
  const takeNotes = (then: string): SettingsNotes => {
    const n = { saved, restarting, bad: settingsBad, then };
    saved = false;
    settingsBad = undefined;
    return n;
  };
  const sentNow = async (): Promise<SentView> => (await deps.sent?.().catch(() => undefined)) ?? { hosted };
  const agentsBody = async (made?: { name: string; scope: McpScopeName; token: string }): Promise<Html> => {
    // One area for agents (#272): their tools here, external MCP tokens (#595), the long-turn ring, and the auto runs' limits.
    const agents = shown().find((p) => p.manifest.id === "agents");
    const auto = agents ? await ownPanel(agents) : undefined;
    const mcpPanel = !hosted && !deps.session ? mcpTokensPanel(await listMcpTokens(env.DB).catch(() => []), { made }) : "";
    return html`${!hosted && deps.agentTools ? agentToolsPanel({ ...deps.agentTools.view(), said: takeToolsSaid() }) : ""}${mcpPanel}${deps.notify ? longTurnPanel(deps.notify.policy()) : ""}${auto ? Panel({ title: "Auto runs", id: "auto", children: auto }) : ""}`;
  };
  let pushReport: string | undefined;
  const takePushReport = () => {
    const r = pushReport;
    pushReport = undefined;
    return r;
  };
  const pushPerson = (c?: Context<AppEnv>) => (hosted ? ((c?.get("who") ?? currentViewer()) ?? "").trim().toLowerCase() : "");
  const areaBody = async (area: AreaId, frame: Frame): Promise<Html> => {
    switch (area) {
      case "look":
        return lookPanel(layout.get(), packThemes());
      case "layout":
        return layoutPanel(await layoutView(frame));
      case "notifications": {
        await deps.notify?.fresh?.();
        const subscriptions = await listSubscriptions(env.DB, hosted ? pushPerson() || "__none__" : undefined).catch(() => []);
        return notifyPanels(deps.notify?.policy() ?? policyOf(undefined), deps.notify?.log() ?? [], packRings, {
          hosted,
          push: { configured: !!vapidOf(env), subscriptions, report: takePushReport() },
        });
      }
      case "writes":
        return writesPanel(await clicks.get().catch(() => new Map()), writeKinds(packs.on));
      case "keys":
        return keysPanel(frame.keys ?? DEFAULT_KEYS, !!currentViewer());
      case "work":
        return html`${codeHostPanel(codeHostNow())}${deps.config ? workPanel(panesView()!, !!deps.restart) : ""}`;
      case "agents":
        return agentsBody();
      case "packs":
        return packsList(packSettings());
      case "calls": {
        // A person on their own snapshot (#544): their own token's quota and what their gathers used.
        const own = deps.ownCalls?.();
        return callsPanels((await (own ?? ghe.calls)?.view(env.DB)) ?? { quota: [], counts: [], now: Date.now() }, forge.name, { own: !!own });
      }
      case "speed":
        return speedPanels(await speed.view(env.DB));
      case "sent":
        return sentPanels(await sentNow());
      case "about":
        return html`${appPanel(deps.info, !!deps.restart, frame.tz)}${setupPanel((await deps.setup?.()) ?? setupNow(frame.operator))}`;
    }
  };
  /** Settings → Packs → one pack: its own panel (and ingest tokens), its manifest's settings, and where else it has some. */
  const showPack = async (c: Context<AppEnv>, id: string, made?: { pack: string; source: string; token: string }) => {
    // The agents pack's settings (auto runs) live in Settings → Agents (#272).
    if (id === "agents" && settingsAreas().includes("agents")) return c.redirect("/settings/agents#auto", 303);
    const k = packSettings().find((x) => x.id === id);
    if (!k) return c.notFound();
    const { frame } = await page();
    const on = shown().find((p) => p.manifest.id === id);
    const offEntry = packs.off.find((o) => o.id === id);
    const settings = manifestSettings(on?.manifest ?? offEntry?.manifest);
    const own = on ? await ownPanel(on, made) : undefined;
    const writes = on ? writeKinds([on]).filter((w) => w.kind.startsWith(`${id}.`)).length : 0;
    const where = html`<p class="t2">${writes ? html`Its writes: <a href="/settings/writes">Settings → Writes</a>. ` : ""}On or off, its refreshes and why: <a href="/packs#pack-${encodeURIComponent(id)}">Packs</a>.</p>`;
    if (made) c.header("Cache-Control", "no-store");
    if (deps.session) {
      const body = html`${offEntry ? Notice({ tone: "warn", children: html`Off: ${offEntry.why}` }) : ""}${own ? Panel({ title: "Its own settings", id: `pack-${id}`, children: own }) : ""}${settings.length ? manifestPanel(id, settings, packs.env, hosted, true, packs.keys?.state) : ""}`;
      return c.html(sessionSettings(frame, { name: k.name, notes: takeNotes(`/settings/packs/${encodeURIComponent(id)}`), body }));
    }
    // What it may ask the model (#466), when it asked for any.
    const asks = on ? aiAsk(on) : undefined;
    if (asks) await aiStore?.load().catch(() => {});
    const ai = asks && aiStore ? aiPanel(id, { ask: asks, grant: aiStore.grant(id), spent: await aiStore.spent(id).catch(() => 0), route: deps.ai?.via, hosted, agents: !!deps.runner || !!deps.agents, mcp: !!deps.mcp }) : "";
    const body = html`${offEntry ? Notice({ tone: "warn", children: html`Off: ${offEntry.why}` }) : ""}${own ? Panel({ title: "Its own settings", id: `pack-${id}`, children: own }) : ""}${ai}${settings.length ? manifestPanel(id, settings, packs.env, hosted, false, packs.keys?.state) : ""}${where}`;
    return c.html(settingsArea(frame, "packs", { areas: settingsAreas(), rows: await rowsNow(frame), notes: takeNotes(`/settings/packs/${encodeURIComponent(id)}`), body, title: k.name, crumbs: [{ href: "/settings/packs", label: "Packs" }] }));
  };
  // What the last "Set up omp/agy" said, shown once on the next Settings.
  let toolsSaid: AgentToolsView["said"];
  const takeToolsSaid = () => {
    const s = toolsSaid;
    toolsSaid = undefined;
    return s;
  };
  app.post("/settings/agent-tools/:h", strictOrigin, async (c) => {
    const h = c.req.param("h");
    if (hosted || !deps.agentTools || !TOOLS_HARNESSES.includes(h as ToolsHarness)) return c.notFound();
    const r = deps.agentTools.register(h as ToolsHarness);
    await logAction(env.DB, { kind: "agents.tools", target: h, detail: "added the dovre MCP server", ok: r.ok, ...(r.ok ? {} : { error: r.why }) }).catch(() => {});
    toolsSaid = r.ok ? { ok: true, text: `${h} gets the packs' tools from its next turn or terminal.` } : { ok: false, text: r.why };
    return c.redirect("/settings/agents", 303);
  });
  app.get("/settings", async (c) => {
    const { frame } = await page();
    return c.html(settingsHome(frame, { areas: settingsAreas(), rows: await rowsNow(frame), q: (c.req.query("q") ?? "").slice(0, 100), notes: takeNotes("/settings") }));
  });
  app.post("/settings/keys", async (c) => {
    const f = await c.req.parseBody({ all: true });
    const on = ([] as unknown[]).concat(f.on ?? []);
    await keyPrefs.set(currentViewer(), { scroll: f.scroll, off: KEY_GROUPS.map((g) => g.id).filter((id) => !on.includes(id)) });
    saved = true;
    return c.redirect("/settings/keys", 303);
  });
  app.post("/settings/writes", async (c) => {
    const f = await c.req.parseBody({ all: true });
    const twice = ([] as unknown[]).concat(f.twice ?? []).filter((v): v is string => typeof v === "string");
    const was = await clicks.get().catch(() => new Map<string, string>());
    await clicks.set(twice);
    const now = await clicks.get().catch(() => new Map<string, string>());
    for (const w of writeKinds(packs.on)) if (was.get(w.kind) !== now.get(w.kind)) await logSetting(c, `writes.${w.kind}`, now.get(w.kind) === "twice" ? "One click → Asks twice" : "Asks twice → One click");
    saved = true;
    return c.redirect("/settings/writes", 303);
  });
  const showAgents = async (c: Context<AppEnv>, made?: { name: string; scope: McpScopeName; token: string }) => {
    const { frame } = await page();
    const body = await agentsBody(made);
    if (made) c.header("Cache-Control", "no-store");
    return c.html(settingsArea(frame, "agents", { areas: settingsAreas(), rows: await rowsNow(frame), notes: takeNotes("/settings/agents"), body }));
  };
  app.post("/settings/mcp/new", strictOrigin, async (c) => {
    if (hosted || deps.session) return c.notFound();
    const f = await c.req.parseBody();
    const name = typeof f.name === "string" ? f.name.trim() : "";
    const scope = typeof f.scope === "string" ? f.scope : "read";
    if (!nameOk(name) || !scopeOk(scope)) {
      settingsBad = [!nameOk(name) ? "the token's name" : "the token's scope"];
      return c.redirect("/settings/agents#mcp-tokens", 303);
    }
    const token = await createMcpToken(env.DB, name, scope);
    await logAction(env.DB, { kind: "mcp.token", target: `${name}:${scope}`, ok: true, detail: "made" }).catch(() => {});
    return showAgents(c, { name, scope, token });
  });
  app.post("/settings/mcp/revoke", strictOrigin, async (c) => {
    if (hosted || deps.session) return c.notFound();
    const f = await c.req.parseBody();
    const id = Number(f.id);
    if (!Number.isInteger(id)) return c.notFound();
    const done = await revokeMcpToken(env.DB, id);
    await logAction(env.DB, { kind: "mcp.token", target: String(id), ok: done, detail: "revoked" }).catch(() => {});
    return c.redirect("/settings/agents#mcp-tokens", 303);
  });
  const ingestPack = (id: unknown) => shown().find((p) => p.ingest && p.manifest.id === id);
  // A new token is shown on the page this answers, once; only its hash is kept.
  app.post("/settings/ingest/new", async (c) => {
    const f = await c.req.parseBody();
    const p = ingestPack(f.pack);
    if (!p) return c.notFound();
    if (!sourceOk(f.source)) {
      settingsBad = ["the source's name"];
      return c.redirect(`/settings/packs/${p.manifest.id}`, 303);
    }
    const token = await createToken(env.DB, p.manifest.id, f.source);
    await logAction(env.DB, { kind: "ingest-token", target: `${p.manifest.id}:${f.source}`, ok: true, detail: "made" }).catch(() => {});
    return showPack(c, p.manifest.id, { pack: p.manifest.id, source: f.source, token });
  });
  app.post("/settings/ingest/revoke", async (c) => {
    const f = await c.req.parseBody();
    const p = ingestPack(f.pack);
    const id = Number(f.id);
    if (!p || !Number.isInteger(id)) return c.notFound();
    const done = await revokeToken(env.DB, p.manifest.id, id);
    await logAction(env.DB, { kind: "ingest-token", target: `${p.manifest.id}:${id}`, ok: done, detail: "revoked" }).catch(() => {});
    return c.redirect(`/settings/packs/${p.manifest.id}`, 303);
  });
  /** When this server started: a page waiting out a restart asks until it changes. */
  app.get("/settings/started", (c) => noStore(c.text(String(startedAt))));
  // The record of calls home, for a security review (#145): the list of kinds, and what was sent.
  app.get("/settings/sent.json", async (c) => {
    c.header("Content-Disposition", 'attachment; filename="dovre-sent.json"');
    return noStore(c.json({ at: Date.now(), catalog: CATALOG, ...(await sentNow()) }));
  });
  app.get("/settings/packs/:id", (c) => showPack(c, c.req.param("id")));
  /** A pack's AI grant (#466): only for a shown pack that asked, only on a machine; logged. */
  app.post("/settings/packs/:id/ai", strictOrigin, async (c) => {
    const id = c.req.param("id");
    const on = shown().find((p) => p.manifest.id === id);
    const asks = on ? aiAsk(on) : undefined;
    if (hosted || deps.session || !aiStore || !on || !asks) return c.notFound();
    await aiStore.load();
    const g = grantOf(await c.req.parseBody(), asks);
    await aiStore.set(id, g);
    const agent = g.level === "agent" ? `; agent: ${g.where.join(" and ") || "nowhere"}, in ${g.repos === "mine" ? "all my repos" : g.repos.join(" ") || "no repos"}, $${g.runUsd} a run, ${g.turns} turns${g.tools.length ? `, tools ${g.tools.join(" ")}` : ""}` : "";
    await logAction(env.DB, { kind: "packs.ai", target: id, detail: `${g.level === "off" ? (g.mcp ? `AI: $${g.dayUsd} a day` : "AI: nothing") : `AI: text, ${g.size}, $${g.dayUsd} a day${agent}`}${g.mcp ? "; MCP calls" : ""}`.slice(0, 300), ok: true }).catch(() => {});
    return c.redirect(`/settings/packs/${encodeURIComponent(id)}#ai`, 303);
  });
  app.get("/settings/:area", async (c) => {
    const area = c.req.param("area");
    if (!isArea(area) || !settingsAreas().includes(area)) return c.notFound();
    const { frame } = await page();
    const notes = takeNotes(`/settings/${area}`);
    const body = await areaBody(area, frame);
    return c.html(settingsArea(frame, area, { areas: settingsAreas(), rows: await rowsNow(frame), notes, body }));
  });
  /** Where code lives (#421): the forge, or none; changing it gathers again (empty without one). */
  app.post("/settings/work/code-host", strictOrigin, async (c) => {
    const host = (await c.req.parseBody()).host;
    if (host !== "none" && host !== "forge") return c.redirect("/settings/work#code-host", 303);
    await onboarding.ready;
    await onboarding.update((was) => {
      const { forge: f, ...rest } = was;
      // Back from None: what the climb was told before, if it named one; else the instance's forge.
      return host === "none" ? { ...rest, forge: "none" } : f && f !== "none" ? was : rest;
    });
    await logAction(env.DB, { kind: "settings.codeHost", target: "work", detail: host === "none" ? "Code lives on: None" : `Code lives on: ${forge.name}`, ok: true }).catch(() => {});
    deps.gatherer.stale();
    saved = true;
    if (host === "forge" && deps.config?.codeHostRestart === "automatic") restartSoon();
    return c.redirect("/settings/work#code-host", 303);
  });
  /** The Work form: kept, then Dovre starts again with it (under the supervisor). */
  for (const path of ["/settings/work"])
    app.post(path, async (c) => {
      if (!deps.config) return c.notFound();
      const { config, bad } = configFromForm(await c.req.parseBody(), deps.config.stored, fixedKeys(), { general: true });
      const back = path;
      if (bad.length) {
        settingsBad = bad;
        return c.redirect(back, 303);
      }
      saved = true;
      await keep(config);
      return c.redirect(back, 303);
    });
  app.post("/settings/notify", async (c) => {
    const form = await c.req.parseBody({ all: true });
    const kinds = new Set([form.kind ?? []].flat().map(String));
    const num = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? Number(v) : undefined);
    await deps.notify?.fresh?.();
    const was = deps.notify?.policy() ?? policyOf(undefined);
    const next = policyOf({
      // The kinds on the form: the core's and the shown packs'; any other keeps what it was.
      kinds: { ...was.kinds, ...Object.fromEntries([...RING_KINDS, ...packRings].map((k) => [k.kind, kinds.has(k.kind)])) },
      // A long turn is set on Settings → Agents (#272).
      longTurnMin: was.longTurnMin,
      bundleSec: num(form.bundleSec),
      quiet: quietOf(form.quietFrom, form.quietTo, form.quietWeekends),
    });
    await deps.notify?.setPolicy(next);
    saved = true;
    return c.redirect("/settings/notifications", 303);
  });
  /** Settings → Agents: how long a turn runs before its end rings (the rest of the policy as it was). */
  app.post("/settings/agents/long-turn", async (c) => {
    if (!deps.notify) return c.notFound();
    const v = (await c.req.parseBody()).longTurnMin;
    await deps.notify.fresh?.();
    await deps.notify.setPolicy(policyOf({ ...deps.notify.policy(), longTurnMin: typeof v === "string" && v.trim() !== "" ? Number(v) : undefined }));
    saved = true;
    return c.redirect("/settings/agents#long-turn", 303);
  });
  app.post("/settings/restart", (c) => {
    // The supervisor (`dovre supervise`, launcher/) starts it again; the page waits on the starting page.
    setTimeout(() => deps.restart?.(), 300);
    return c.redirect("/settings/about", 303);
  });
  app.post("/settings/notify/test", (c) => {
    deps.notify?.test();
    return c.redirect("/settings/notifications#rang-lately", 303);
  });
  // ── Core Web Push (/settings/push/*) ──
  app.get("/settings/push/public-key", (c) => {
    const v = vapidOf(env);
    c.header("Cache-Control", "no-store");
    return v ? c.json({ publicKey: v.publicKey }) : c.json({ error: NO_VAPID }, 503);
  });
  app.post("/settings/push/subscribe", strictOrigin, async (c) => {
    const who = pushPerson(c);
    if (hosted && !who) return c.json({ ok: false, error: "No verified operator." }, 403);
    const jsonReq = (c.req.header("content-type") ?? "").includes("application/json");
    const body = jsonReq ? await c.req.json().catch(() => ({})) : await c.req.parseBody();
    const input = subscriptionInput(body as Record<string, unknown>);
    if (!input) return jsonReq ? c.json({ ok: false, error: "Invalid push subscription." }, 400) : c.text("Invalid push subscription.", 400);
    const row = await saveSubscription(env.DB, { ...input, person: who, userAgent: input.userAgent ?? c.req.header("user-agent")?.slice(0, 300) ?? null });
    await logAction(env.DB, { kind: "push-subscribe", target: `push/${row.id}`, detail: new URL(input.endpoint).host, ok: true }).catch(() => {});
    pushReport = "This device is subscribed to Web Push.";
    return jsonReq ? c.json({ ok: true }) : c.redirect("/settings/notifications#push-devices", 303);
  });
  app.post("/settings/push/unsubscribe", strictOrigin, async (c) => {
    const who = pushPerson(c);
    if (hosted && !who) return c.text("No verified operator.", 403);
    const form = await c.req.parseBody();
    const id = typeof form.id === "string" ? form.id.slice(0, 200) : "";
    if (!id) return c.text("Missing subscription id.", 400);
    const removed = await removeSubscription(env.DB, id, who || undefined);
    await logAction(env.DB, { kind: "push-unsubscribe", target: `push/${id}`, ok: removed, error: removed ? undefined : "not subscribed" }).catch(() => {});
    pushReport = removed ? "Device removed." : "That device wasn't subscribed.";
    return c.redirect("/settings/notifications#push-devices", 303);
  });
  app.post("/settings/push/test", strictOrigin, async (c) => {
    const who = pushPerson(c);
    if (hosted && !who) return c.text("No verified operator.", 403);
    const report = await sendPush(
      { db: env.DB, vapid: vapidOf(env) },
      { title: "Dovre test push", body: "Web Push reaches this device.", href: "/settings/notifications", tag: "test", tone: "ok" },
      { person: who || undefined },
    );
    await logAction(env.DB, { kind: "push-test", target: "push", detail: `sent ${report.sent}, dropped ${report.dropped}, failed ${report.failed}`, ok: !report.problem, error: report.problem }).catch(() => {});
    pushReport = report.problem ?? `Test push: sent to ${report.sent} device${report.sent === 1 ? "" : "s"}, ${report.dropped} removed, ${report.failed} failed.`;
    return c.redirect("/settings/notifications#push-devices", 303);
  });
  /**
   * One setting changed by itself (#185), through its own route: its page's whole form with this
   * one value, sent as the page sends it, so the same checks answer. No second way to write a setting.
   */
  /** A Settings route's form, sent as its page sends it (`from`'s cookies and origin), marked as proposed by `by`. */
  const send = async (from: Request, action: string, fields: [string, string][], by: string, o: { env?: unknown; ctx?: unknown }) => {
    const headers = new Headers(from.headers);
    headers.set("content-type", "application/x-www-form-urlencoded");
    headers.delete("content-length");
    const req = new Request(new URL(action, from.url), { method: "POST", headers, body: new URLSearchParams(fields).toString() });
    const mark: { by: string; logged?: boolean } = { by };
    proposed.set(req, mark);
    return { res: await app.fetch(req, o.env as never, o.ctx as never), mark };
  };
  const change: SettingsApi["change"] = async (from, id, to, by, o = {}) => {
    const rowNow = async () => (await api.rows()).find((r) => r.id === id);
    const row = await rowNow();
    if (!row) return { ok: false, why: "Dovre has no setting by that name here." };
    if (!row.change) return { ok: false, why: "That one is only changed on its own page.", href: row.href };
    const v = changeTo(row.change, to);
    if (v === null) return { ok: false, why: "That isn't a value it takes.", href: row.href };
    if (row.change.loosens?.(v) && !o.twice) return { ok: false, ask: true, why: "That lets a write through on one click.", href: row.href };
    const { action, fields } = row.change.post(v);
    const { res, mark } = await send(from, action, fields, by, o);
    const after = res.status >= 300 && res.status < 400 ? await rowNow() : undefined;
    if (after?.change?.value !== v) return { ok: false, why: "Its page didn't take the change.", href: row.href };
    const text = `${row.label}: ${changeLabel(row.change, row.change.value)} → ${changeLabel(after.change, v)}`;
    if (!mark.logged) await logAction(env.DB, { kind: "settings.change", target: id, detail: `${changeLabel(row.change, row.change.value)} → ${changeLabel(after.change, v)} · proposed by ${by}`.slice(0, 300), ok: true }).catch(() => {});
    return { ok: true, label: row.label, was: row.change.value, now: v, text, href: row.href };
  };
  // Only the areas this instance has, as Settings' own search shows them.
  const api: SettingsApi = {
    rows: async () => {
      const areas = settingsAreas();
      return (await rowsNow((await page()).frame)).filter((r) => areas.includes(r.area));
    },
    change,
  };
  apis.set(app, api);
  return { keep, settleSettings, settingsAreas, restarting: () => restarting, settings: api };
}
