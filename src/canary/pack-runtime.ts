/**
 * Runs packs written to `contract.ts`: their storage, settings, sources and actions, each kept apart
 * from the others. Nothing here throws because of a pack; it shows that pack's failure instead.
 */
import type { D1 } from "../db.ts";
import { isIcon } from "../ui/icons.ts";
import type { ActionHandler, ActionResult } from "./actions.ts";
import { type ActionDescriptor, validateActions, validateBlocks } from "./blocks.ts";
import type { ActionOutcome, ActionUse, AnyPack, IngestAccess, PackContext, PackShown } from "./contract.ts";
import { assertUrl } from "./blocks/validate-actions.ts";
import { APP_LOCAL_ONLY, type AppFile, type AppShown, type CallDone, answerCall, appFiles, appProblem } from "./pack-app.ts";
import { filesProblem, filesShown, takeFile } from "./pack-files.ts";
import { createPackIngest } from "./pack-ingest.ts";
import { createPackUi } from "./pack-ui.ts";
import { type RuntimeKind, isExecutionAllowed, resolvePackSettings } from "./hosted.ts";
import { type Pack, type PackViewLoader, workspace } from "./pack.ts";
import { type KvStore, applyPackMigrations, createMemoryKv, scopedKv } from "./persistence.ts";
import { type PackContribution, projectHomeViews } from "./projections.ts";
import { type HostServices, serviceGetters } from "./services.ts";
import type { SnapshotSource, SourceStatus } from "./snapshot.ts";

const PACK_ID_RE = /^[a-z][a-z0-9-]*$/;
const PART_RE = /^[a-z][a-z0-9_-]*$/;

export type PackRuntimeOptions = {
  packs: readonly AnyPack[];
  runtime: RuntimeKind;
  env?: Record<string, string | undefined>;
  db?: D1;
  kv?: KvStore;
  /** What the host does for packs. One that's missing throws when a pack uses it. */
  services?: Partial<HostServices>;
  /** Ids no pack may have, besides those of the packs beside it. */
  reserved?: ReadonlySet<string>;
  /** Where sign-ins come back to; a pack's own is this and its id. Packs can't have any without it. */
  callbackBase?: string;
  /** Where apps send to; a pack's own is this and its id. Packs can't take anything in without it. */
  ingestBase?: string;
  /** Packs' pages can take files. They can't otherwise. */
  takesFiles?: boolean;
  /** Packs can draw pages themselves. They show only their blocks otherwise, and say so. */
  runsApps?: boolean;
  /** Longest a source may read. One that takes longer has failed; no limit otherwise. */
  sourceMs?: number;
  now?: () => number;
  log?: (line: string) => void;
};

export type PackRuntime = {
  /** The packs' sources, for the host's snapshot store. */
  sources(everyMs: number): SnapshotSource[];
  /** Every pack as it is now, with what it flags. One that can't be shown is a page that says so; the log says why. */
  show(
    statuses: Record<string, SourceStatus>,
    at: { viewer?: string; now: number; taken: readonly Pack[] },
  ): Pack[];
  /** What the packs have read, so a change that only one person sees still counts as one. */
  digest(statuses: Record<string, SourceStatus>): string[];
  /**
   * What the packs flag for everyone, for a list that's shared and kept (`signals.ts`). A pack that
   * can't be shown is stale here, so nothing takes its silence for good news.
   */
  shared(statuses: Record<string, SourceStatus>, now: number): PackContribution[];
  /** Gives a pack the sign-in that came back to its address. Undefined when no pack waits for one there. */
  callback(id: string, params: Record<string, string>, refresh: (sourceId: string) => Promise<void>): Promise<{ ok: boolean; message: string } | undefined>;
  /** Gives a pack what an app posted to its address. Undefined when no pack takes anything there. */
  ingest(id: string, path: string, request: Request): Promise<Response | undefined>;
  /** Gives a pack a file from its page. Undefined when no such pack takes any. */
  file(id: string, name: string, request: Request, refresh: (sourceId: string) => Promise<void>): Promise<ActionResult | undefined>;
  /** A file of a page that a pack draws itself. Undefined when there's none by that name. */
  appFile(id: string, name: string): AppFile | undefined;
  /** Asks a pack what its own page wants to know. Undefined when it has no such call. `done` hears of one that writes. */
  call(id: string, name: string, request: Request, refresh: (sourceId: string) => Promise<void>, done?: CallDone): Promise<Response | undefined>;
  /** Handles these packs' actions and passes any other on. */
  handler(refresh: (sourceId: string) => Promise<void>, others?: ActionHandler): ActionHandler;
};

/** `blocked`: why it doesn't run. `why` is for the log, when that says more. */
type Blocked = { say: string; why?: string };
type Loaded = { def: AnyPack; ctx: PackContext; blocked?: Blocked; app?: { shown: AppShown; files: ReadonlyMap<string, AppFile> } };

/** Longest an opened record waits for its details. */
const DETAILS_MS = 10_000;
/** Before tables that couldn't be set up are tried once more. */
const RETRY_MS = 250;

/** Gives up on `work` after `ms`. What it answers later is lost. */
async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("It took too long to answer.")), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

const messageOf = (err: unknown) => (err instanceof Error && err.message ? err.message : String(err));
/** Core calls the person at their own machine "local" in some places and nobody in others. A pack hears nobody. */
const personOf = (viewer: string | undefined) => (!viewer || viewer === "local" ? {} : { viewer });
const sourceId = (pack: string, key: string) => `${pack}:${key}`;

const IN_LOG = "The reason is in Dovre's log.";

/** The page a pack gets when it can't be shown. `why` is Dovre's own words, never an exception's: everyone signed in reads it. */
function standIn(def: AnyPack, summary: string, why = IN_LOG): Pack {
  const blocks = (value: string) => validateBlocks([{ kind: "properties", title: summary, fields: [{ label: "Why", value, tone: "warn" }] }]);
  return { id: def.id, name: def.name, icon: isIcon(def.icon) ? def.icon : "alert", about: def.about, summary, entries: [], page: { blocks: blocks(why) } };
}

function describe(def: AnyPack, uses: readonly ActionUse[] | undefined): ActionDescriptor[] | undefined {
  return uses?.map(({ do: name, ...use }) => {
    if (!def.actions || !Object.hasOwn(def.actions, name)) throw new Error(`Unknown action "${name}"`);
    const op = `${def.id}.${name}`;
    return { ...use, op, writeKind: op };
  });
}

function toPack(def: AnyPack, shown: PackShown): Pack {
  const { entries = [], page, summary, badge, layout } = shown;
  // Field by field: whatever else is there, such as `replaces`, isn't a pack's to say.
  return {
    ...(summary !== undefined ? { summary } : {}),
    ...(badge ? { badge } : {}),
    ...(layout ? { layout } : {}),
    id: def.id,
    name: def.name,
    icon: def.icon,
    about: def.about,
    ...(def.shortcut ? { shortcut: def.shortcut } : {}),
    entries: entries.map(({ actions, ...entry }) => ({ ...entry, ...(actions ? { actions: describe(def, actions) } : {}) })),
    ...(page ? { page: { blocks: page.blocks, ...(page.actions ? { actions: describe(def, page.actions) } : {}) } } : {}),
    defaultClicks: Object.fromEntries(
      Object.entries(def.actions ?? {}).map(([name, a]) => [`${def.id}.${name}`, a.clicks ?? "once"]),
    ),
  };
}

export async function createPackRuntime(opts: PackRuntimeOptions): Promise<PackRuntime> {
  const now = opts.now ?? Date.now;
  const log = opts.log ?? ((line: string) => console.error(line));
  const kv = opts.kv ?? createMemoryKv({ now });
  const inbox = createPackIngest({ kv, now, log });
  const loaded = new Map<string, Loaded>();
  // `show` runs often, so a failure is logged when it starts or changes, not every time.
  const said = new Map<string, string>();
  // Packs left out because one of Dovre's own has the id. Their actions mustn't answer on its pages.
  const hidden = new Set<string>();
  const report = (id: string, why: string) => {
    if (said.get(id) === why) return;
    said.set(id, why);
    log(`Pack ${id}: ${why}`);
  };

  async function load(def: AnyPack): Promise<Loaded> {
    let settings: ReturnType<typeof resolvePackSettings> | undefined;
    try {
      settings = resolvePackSettings(def.settings ?? [], opts.env ?? {});
    } catch (err) {
      log(`Pack ${def.id}: its settings: ${messageOf(err)}`);
    }
    const ctx: PackContext = Object.defineProperties({
      settings: Object.freeze(settings?.values ?? {}),
      get db(): D1 {
        if (!def.migrations?.length) throw new Error("A pack needs migrations to use the database.");
        return opts.db!;
      },
      get callbackUrl(): string {
        if (!def.signIn || !opts.callbackBase) throw new Error("This Dovre has nowhere for a sign-in to come back to.");
        return `${opts.callbackBase}/${def.id}`;
      },
      get ingest(): IngestAccess {
        if (!def.ingest || !opts.ingestBase) throw new Error("This Dovre has nowhere for apps to send to.");
        return inbox.access(def.id, `${opts.ingestBase}/${def.id}`);
      },
      kv: scopedKv(kv, def.id),
      now,
      log: (line: string) => log(`Pack ${def.id}: ${line}`),
    }, Object.getOwnPropertyDescriptors(serviceGetters(opts.services))) as PackContext;
    const blocked = async (): Promise<Blocked | undefined> => {
      if (!isExecutionAllowed(def.execution, opts.runtime)) {
        return { say: def.execution === "local-only" ? "It only runs on your own machine." : "It only runs hosted." };
      }
      for (const name of [...Object.keys(def.sources ?? {}), ...Object.keys(def.actions ?? {})]) {
        if (!PART_RE.test(name)) return { say: IN_LOG, why: `"${name}" can't name a source or an action.` };
      }
      // Every page draws the icon, so an unknown one would take them all down.
      if (!isIcon(def.icon)) return { say: "It has an icon Dovre doesn't know.", why: `there's no icon ${JSON.stringify(def.icon)}.` };
      for (const [name, s] of Object.entries(def.sources ?? {})) {
        if (typeof s?.load !== "function") return { say: IN_LOG, why: `the source "${name}" has no load.` };
      }
      for (const [name, a] of Object.entries(def.actions ?? {})) {
        if (typeof a?.run !== "function") return { say: IN_LOG, why: `the action "${name}" has no run.` };
      }
      if (def.ingest && typeof def.ingest.take !== "function") return { say: IN_LOG, why: "its ingest has no take." };
      const most = def.ingest?.maxBytes;
      if (most !== undefined && !(Number.isFinite(most) && most > 0)) return { say: IN_LOG, why: "its ingest has a maxBytes that isn't a size." };
      const noFiles = filesProblem(def);
      if (noFiles) return { say: IN_LOG, why: noFiles };
      const noApp = appProblem(def, (name) => PART_RE.test(name));
      if (noApp) return { say: IN_LOG, why: noApp };
      if (!settings) return { say: `Its list of settings isn't right. ${IN_LOG}` };
      if (!settings.ok) return { say: `It needs settings: ${settings.missing.join(", ")}.` };
      if (!def.migrations?.length) return undefined;
      if (!opts.db) return { say: "It needs a database." };
      const migrate = () => applyPackMigrations(opts.db!, def.id, def.migrations!, { now });
      try {
        // Two copies of a Worker can start at once, and the one that comes second finds the table there.
        await migrate().catch(async () => {
          await new Promise((done) => setTimeout(done, RETRY_MS));
          await migrate();
        });
        return undefined;
      } catch (err) {
        return { say: `Its tables couldn't be set up. ${IN_LOG}`, why: `Its tables couldn't be set up: ${messageOf(err)}` };
      }
    };
    const stop = await blocked();
    if (stop) report(def.id, stop.why ?? stop.say);
    return { def, ctx, ...(stop ? { blocked: stop } : def.app && opts.runsApps ? { app: await appFiles(def.id, def.app) } : {}) };
  }

  for (const def of opts.packs) {
    // Without an id of its own a pack has no page to say anything on.
    if (typeof def?.id !== "string") {
      log("A pack is left out: it has no id.");
      continue;
    }
    if (!PACK_ID_RE.test(def.id) || loaded.has(def.id) || opts.reserved?.has(def.id)) {
      log(`Pack ${JSON.stringify(def.id)} is left out: its id is ${PACK_ID_RE.test(def.id) ? "taken" : "invalid"}.`);
      continue;
    }
    loaded.set(def.id, await load(def));
  }

  /** Adds what a record reads when it's opened. A read that fails leaves the record, and says so on it. */
  function detailsLoader({ def, ctx }: Loaded, viewer: string | undefined): PackViewLoader {
    const page = `packs ${def.id}`;
    return async (command, base) => {
      const id = command.startsWith(`${page} show `) ? command.slice(page.length + 6) : "";
      if (!id || id.includes(" ")) return undefined;
      try {
        const data = await within(def.details!.load(ctx, { id, ...personOf(viewer) }), DETAILS_MS);
        const ui = createPackUi(def.id);
        const shown = def.details!.show({ data, id, now: now(), ui });
        const facts = (shown.facts ?? []).filter(Boolean);
        const own = (cmd: string) => cmd === page || cmd.startsWith(`${page} `);
        const more = validateBlocks([...(facts.length ? [ui.facts(undefined, facts)] : []), ...(shown.blocks ?? []).filter(Boolean)], { isValidCommand: own });
        const uses = (shown.actions ?? []).filter((a): a is ActionUse => Boolean(a));
        const actions = [...(base.actions ?? []), ...(describe(def, uses) ?? [])];
        said.delete(command);
        return { view: { ...base, ...(more.length ? { blocks: [...(base.blocks ?? []), ...more] } : {}), ...(actions.length ? { actions: validateActions(actions) } : {}) } };
      } catch (err) {
        const why = messageOf(err);
        if (said.get(command) !== why) log(`Pack ${def.id}: details couldn't be read: ${why}`);
        said.set(command, why);
        const problem = "The latest details couldn't be read.";
        const note = validateBlocks([{ kind: "properties", title: "Not up to date", fields: [{ label: "Latest", value: problem, tone: "bad" }] }]);
        return { view: { ...base, blocks: [...note, ...(base.blocks ?? [])] }, problem };
      }
    };
  }

  function showOne(pack: Loaded, statuses: Record<string, SourceStatus>, at: { viewer?: string; now: number }) {
    const { def } = pack;
    const sources = Object.fromEntries(
      Object.keys(def.sources ?? {}).map((key) => {
        const s = statuses[sourceId(def.id, key)];
        return [key, { state: s?.state ?? "idle", data: s?.data ?? null, error: s?.error ?? null, updatedAt: s?.updatedAt ?? null }];
      }),
    );
    const shown = def.show({ sources, now: at.now, ui: createPackUi(def.id), ...personOf(at.viewer) });
    if (typeof (shown as { then?: unknown } | undefined)?.then === "function") {
      void Promise.resolve(shown).catch(() => {});
      throw new Error("show must answer at once, not with a promise.");
    }
    // Now and Needs draw these, so an unknown one would take them down.
    for (const row of shown.home?.attention ?? []) {
      if (row.icon !== undefined && !isIcon(row.icon)) throw new Error(`there's no icon ${JSON.stringify(row.icon)}.`);
    }
    const failing = Object.values(sources).find((s) => s.state === "stale" || s.state === "error");
    const contribution: PackContribution = {
      ...shown.home,
      packId: def.id,
      packName: def.name,
      stale: Boolean(failing),
      ...(failing?.error ? { staleNote: failing.error.slice(0, 160) } : {}),
    };
    const built = { ...toPack(def, shown), contributions: contribution, ...(def.files && opts.takesFiles ? { files: filesShown(def.files) } : {}), ...(def.app ? { app: pack.app?.shown ?? { note: APP_LOCAL_ONLY } } : {}) };
    if (def.details) built.loadView = detailsLoader(pack, at.viewer);
    // A workspace of its own: whatever the real one would refuse, it refuses here first.
    workspace(def.name, [built], () => {
      const home = projectHomeViews([contribution], { now: at.now, timeZone: "UTC" });
      return [home.now, home.today, home.needs];
    });
    return built;
  }

  return {
    sources: (everyMs) =>
      [...loaded.values()].flatMap(({ def, ctx, blocked }) =>
        Object.entries(def.sources ?? {}).filter(([, source]) => source).map(([key, source]) => ({
          id: sourceId(def.id, key),
          label: `${def.name}: ${source.label ?? key}`,
          enabled: !blocked,
          intervalMs: everyMs > 0 ? (source.everyMs ?? everyMs) : 0,
          ...(source.staleMs !== undefined ? { staleMs: source.staleMs } : {}),
          load: async () => (opts.sourceMs ? within(source.load(ctx), opts.sourceMs) : source.load(ctx)),
          ...(source.isEmpty ? { isEmpty: (data: unknown) => source.isEmpty!(data) } : {}),
        })),
      ),

    digest: (statuses) =>
      [...loaded.values()].flatMap(({ def }) => Object.keys(def.sources ?? {}).map((key) => {
        const s = statuses[sourceId(def.id, key)];
        try {
          return JSON.stringify(s?.data, (_, v) => (v instanceof Map || v instanceof Set ? [...v] : typeof v === "bigint" ? `${v}n` : v)) ?? "";
        } catch {
          // Data that can't be written down counts as changed whenever it's read.
          return String(s?.updatedAt);
        }
      })),

    show(statuses, at) {
      const packs: Pack[] = [];
      // A pack that `replaces` an id has that one too: without this the pack would be gone with no word of why.
      const ids = new Map<string, string>(at.taken.flatMap((p) => [p.id, ...(p.replaces ?? [])].map((id) => [id, p.name] as const)));
      const keys = new Set(["h", "y", "x", ...at.taken.map((p) => p.shortcut)]);
      for (const pack of loaded.values()) {
        const { def } = pack;
        if (ids.has(def.id)) {
          hidden.add(def.id);
          report(def.id, `left out, because Dovre's own ${ids.get(def.id)} has the id "${def.id}". Give the pack another id.`);
          continue;
        }
        hidden.delete(def.id);
        if (pack.blocked) {
          packs.push(standIn(def, "Not running", pack.blocked.say));
          continue;
        }
        try {
          const built = showOne(pack, statuses, at);
          // The first pack to ask for a key gets it.
          if (built.shortcut && keys.has(built.shortcut)) delete built.shortcut;
          else keys.add(built.shortcut);
          packs.push(built);
          said.delete(def.id);
        } catch (err) {
          report(def.id, messageOf(err));
          packs.push(standIn(def, "Can't be shown"));
        }
      }
      return packs;
    },

    shared: (statuses, now) =>
      [...loaded.values()].filter(({ def }) => !hidden.has(def.id)).map((pack) => {
        const { def } = pack;
        const silent: PackContribution = { packId: def.id, packName: def.name, stale: true };
        if (pack.blocked) return silent;
        try {
          return showOne(pack, statuses, { now }).contributions;
        } catch {
          // `show` has already logged why.
          return silent;
        }
      }),

    async callback(id, params, refresh) {
      const pack = loaded.get(id);
      if (!pack?.def.signIn || pack.blocked || hidden.has(id) || !opts.callbackBase) return undefined;
      const given = Object.fromEntries(Object.entries(params).slice(0, 20).map(([k, v]) => [k, v.slice(0, 4000)]));
      try {
        const res = await pack.def.signIn.finish(pack.ctx, given);
        if (res.ok) await Promise.all(Object.keys(pack.def.sources ?? {}).map((key) => refresh(sourceId(id, key))));
        return { ok: res.ok, message: res.message };
      } catch (err) {
        // Whoever came may be nobody we know, so the reason goes to the log.
        log(`Pack ${id}: a sign-in failed: ${messageOf(err)}`);
        return { ok: false, message: "The sign-in couldn't be finished. Dovre's log says why." };
      }
    },

    async ingest(id, path, request) {
      const pack = loaded.get(id);
      if (!pack?.def.ingest || pack.blocked || hidden.has(id) || !opts.ingestBase) return undefined;
      return inbox.receive(id, pack.def.ingest, pack.ctx, path, request);
    },

    async file(id, name, request, refresh) {
      const pack = loaded.get(id);
      if (!pack?.def.files || !opts.takesFiles || pack.blocked || hidden.has(id)) return undefined;
      try {
        return await takeFile(pack.def.files, pack.ctx, name, request);
      } catch (err) {
        log(`Pack ${id}: couldn't take a file: ${messageOf(err)}`);
        return { ok: false, message: "It couldn't be taken in. Dovre's log says why." };
      } finally {
        await Promise.all(Object.keys(pack.def.sources ?? {}).map((key) => refresh(sourceId(id, key))));
      }
    },

    appFile: (id, name) => (hidden.has(id) ? undefined : loaded.get(id)?.app?.files.get(name)),

    async call(id, name, request, refresh, done) {
      const pack = loaded.get(id);
      if (!pack?.app || hidden.has(id)) return undefined;
      return answerCall(pack.def.app!, pack.ctx, name, request, (why) => log(`Pack ${id}: ${why}`), {
        done,
        refresh: async () => void (await Promise.all(Object.keys(pack.def.sources ?? {}).map((key) => refresh(sourceId(id, key))))),
      });
    },

    handler: (refresh, others) => async (input, descriptor, view) => {
      const dot = descriptor.op.indexOf(".");
      const pack = loaded.get(descriptor.op.slice(0, dot));
      const name = descriptor.op.slice(dot + 1);
      if (!pack || hidden.has(pack.def.id) || view.pack !== pack.def.id) {
        return others ? others(input, descriptor, view) : { ok: false, message: `Unsupported action: ${descriptor.op}` };
      }
      const action = pack.def.actions && Object.hasOwn(pack.def.actions, name) ? pack.def.actions[name] : undefined;
      if (!action || pack.blocked) return { ok: false, message: "Action is no longer available." };
      let res: ActionOutcome;
      let goTo: string | undefined;
      try {
        res = await action.run(pack.ctx, {
          target: descriptor.target ?? {},
          fields: input.fields,
          version: input.version,
          ...personOf(input.viewer),
        });
        if (typeof res?.message !== "string") throw new Error("it answered without a message.");
        if (res.ok && res.goTo !== undefined) {
          if (!pack.def.signIn || !opts.callbackBase) throw new Error("only a pack with a sign-in can send the browser elsewhere.");
          goTo = assertUrl(res.goTo, "goTo");
        }
      } catch (err) {
        // The answer goes to the page's address and the kept log of writes, so the reason doesn't.
        log(`Pack ${pack.def.id}: ${name} failed: ${messageOf(err)}`);
        res = { ok: false, message: "Something went wrong. It may have gone through in part, so check before you try again. Dovre's log says why." };
      }
      // Nothing has changed yet, and the browser is on its way out.
      if (goTo) return { ok: true, message: res.message, goTo };
      // Also after a refusal: that usually means the page was behind.
      await Promise.all(Object.keys(pack.def.sources ?? {}).map((key) => refresh(sourceId(pack.def.id, key))));
      return { ok: res.ok, message: res.message, ...(res.next ? { next: res.next } : {}) };
    },
  };
}
