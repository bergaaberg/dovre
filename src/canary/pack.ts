/** Private read models for trusted canary adapters. No pack markup or command handlers: a page a pack draws itself is only named here (`pack-app.ts`). */
import type { AppShown } from "./pack-app.ts";
import type { FilesShown } from "./pack-files.ts";
import type { IconName } from "../ui/icons.ts";
import type { ExecutionMode } from "./hosted.ts";
import type { PackContribution } from "./projections.ts";
import { SURFACE_MOUNT_ID_RE, type SurfaceRenderer } from "./surface-registry.ts";
import {
  type ActionDescriptor,
  type Block,
  type FieldValue,
  type LeafBlock,
  type PackPage,
  type Tone,
  blocksToSections,
  validateActions,
  validateBlocks,
  validateFields,
} from "./blocks.ts";
import {
  type OperationSpec,
  buildOperations,
  helpSections,
  parseCanonicalList,
  routesFromOperations,
} from "./operations.ts";

export type Row = { title: string; note: string; command?: string; icon?: IconName };
type Section = { title: string; rows: Row[] };
export type ViewBadge = { text: string; tone?: Tone };
export type View = {
  command: string;
  title: string;
  summary: string;
  layout: "overview" | "directory" | PackLayout | "detail";
  sections: Section[];
  pack?: string;
  badge?: ViewBadge;
  blocks?: Block[];
  actions?: ActionDescriptor[];
  /** Files that can be dropped on this page. */
  files?: FilesShown;
  /** What the pack draws on this page itself. */
  app?: AppShown;
  /** Seconds between looks while the page is open and in sight, for what changes by the minute. */
  refreshEvery?: number;
  rex?: { kind: "session" | "issue" | "review" | "resume"; repo: string; version: string; agents: string[] };
};
type PackLayout = "list" | "board" | "timeline";
export type Entry = {
  id: string;
  title: string;
  note: string;
  detail: string;
  detailNote?: string;
  group: string;
  properties?: FieldValue[];
  blocks?: LeafBlock[];
  actions?: ActionDescriptor[];
};
export type PackViewResolver = (command: string, base: View) => View | undefined;
/** A view with data read for it when it's opened; `problem` is why some of that couldn't be read. */
export type OpenedView = { view: View; problem?: string };
export type PackViewLoader = (command: string, base: View) => Promise<OpenedView | undefined>;
export type PackAssistInput = {
  action: string;
  text: string;
  cursor: number;
  viewer?: string;
};
export type PackAssistItem = {
  kind: string;
  label: string;
  insert: string;
  detail?: string;
};
export type PackAssistResult = {
  replaceStart: number;
  replaceEnd: number;
  context: string;
  items: PackAssistItem[];
  quick?: readonly string[];
};
export type PackAssistHandler = (input: PackAssistInput) => Promise<PackAssistResult | undefined> | PackAssistResult | undefined;
export type PackFormatInput = {
  action: string;
  text: string;
  mode?: string;
  viewer?: string;
};
export type PackFormatResult =
  | { ok: true; text: string }
  | { ok: false; code: string; message: string };
export type PackFormatHandler = (input: PackFormatInput) => Promise<PackFormatResult | undefined> | PackFormatResult | undefined;
export type Pack = {
  id: string;
  name: string;
  icon: IconName;
  about: string;
  entries: Entry[];
  layout?: PackLayout;
  shortcut?: string;
  summary?: string;
  page?: PackPage;
  contributions?: PackContribution;
  replaces?: readonly string[];
  operations?: readonly OperationSpec[];
  resolveView?: PackViewResolver;
  /** Reads more for a view that already resolved, on every open and before every write from it. */
  loadView?: PackViewLoader;
  /** Optional read-only live input completion handler served at GET /api/assist. */
  assist?: PackAssistHandler;
  /** Optional read-only input autoformat handler served at POST /api/format. */
  format?: PackFormatHandler;
  /** Files its page takes. */
  files?: FilesShown;
  /** The page it draws itself. */
  app?: AppShown;
  badge?: ViewBadge;
  execution?: ExecutionMode;
  defaultClicks?: Readonly<Record<string, "once" | "twice">>;
  /** Optional pack-owned SSR surface mount renderers (e.g. "sql", "parquet"). */
  surfaces?: Readonly<Record<string, SurfaceRenderer>>;
};

export function workspace(label: string, packs: Pack[],
  home: (views: ReadonlyMap<string, View>) => View[]) {
  if (!packs.length) throw new Error("A workspace needs a pack");
  const replaced = new Map<string, string>();
  for (const p of packs) {
    for (const target of p.replaces ?? []) {
      if (!/^[a-z][a-z0-9-]*$/.test(target) || target === p.id) {
        throw new Error(`Invalid replaces target "${target}" in pack "${p.id}"`);
      }
      replaced.set(target, p.id);
    }
  }
  const activePacks = packs.filter((p) => !replaced.has(p.id));
  const packResolvers = new Map<string, PackViewResolver>();
  const packLoaders = new Map<string, PackViewLoader>();
  const packAssists = new Map<string, PackAssistHandler>();
  const packFormats = new Map<string, PackFormatHandler>();
  const defaultClicks = new Map<string, "once" | "twice">();
  const surfaceRenderers = new Map<string, SurfaceRenderer>();
  const views = Object.assign(new Map<string, View>(), {
    label,
    routes: [] as string[],
    operations: [] as OperationSpec[],
    jumps: new Map([["now", "h"], ["today", "y"], ["packs", "x"]]),
    replaced: replaced as ReadonlyMap<string, string>,
    packResolvers,
    packLoaders,
    packAssists,
    packFormats,
    defaultClicks,
    surfaceRenderers: surfaceRenderers as ReadonlyMap<string, SurfaceRenderer>,
  });
  const add = (v: View) => {
    if (v.command.length > 250 || views.has(v.command) || !/^[a-zA-Z0-9-]+(?: [a-zA-Z0-9-]+)*$/.test(v.command)) throw new Error("Invalid canary command");
    views.set(v.command, v);
  };
  const directory: Row[] = [];
  const pendingValidation: { view: View; page?: PackPage; entry?: Entry }[] = [];
  for (const p of activePacks) {
    const command = "packs " + p.id;
    if ((command + " list --limit 100").length > 250 || !/^[a-z][a-z0-9-]*$/.test(p.id) || p.id === "info") throw new Error("Invalid pack id");
    if (p.resolveView) packResolvers.set(p.id, p.resolveView);
    if (p.loadView) packLoaders.set(p.id, p.loadView);
    if (p.assist) packAssists.set(p.id, p.assist);
    if (p.format) packFormats.set(p.id, p.format);
    if (p.defaultClicks) {
      for (const [kind, mode] of Object.entries(p.defaultClicks)) {
        defaultClicks.set(kind, mode);
      }
    }
    if (p.surfaces) {
      for (const [mount, renderer] of Object.entries(p.surfaces)) {
        if (!SURFACE_MOUNT_ID_RE.test(mount)) {
          throw new Error(`Invalid surface mount "${mount}" in pack "${p.id}"`);
        }
        surfaceRenderers.set(mount, renderer);
      }
    }
    if (p.shortcut !== undefined) {
      if (!/^[a-z]$/.test(p.shortcut) || [...views.jumps.values()].includes(p.shortcut)) throw new Error("Invalid pack shortcut");
      views.jumps.set(command, p.shortcut);
    }
    const groups = new Map<string, Row[]>();
    const rows = p.entries.map(e => {
      const show = command + " show " + e.id;
      if (!/^[a-zA-Z0-9-]+$/.test(e.id)) throw new Error("Invalid record id");
      const row = { title: e.title, note: e.note, command: show, icon: p.icon };
      const group = groups.get(e.group) ?? [];
      group.push(row);
      groups.set(e.group, group);
      const detailView: View = { command: show, title: e.title, summary: e.note, layout: "detail", pack: p.id,
        sections: [{ title: e.group, rows: [{ title: e.detail, note: e.detailNote ?? e.id }, { title: "Back to " + p.name, note: "", command, icon: p.icon }] }] };
      if (e.properties || e.blocks || e.actions) pendingValidation.push({ view: detailView, entry: e });
      add(detailView);
      return row;
    });
    const sections = groups.size > 0
      ? [...groups].map(([title, rows]) => ({ title, rows }))
      : p.page ? blocksToSections(p.page.blocks) : [];
    const summary = p.summary || [...groups].map(([label, items]) => items.length + " " + label.toLowerCase()).join(" · ") || "No activity";
    directory.push({ title: p.name, note: summary, command: "packs info " + p.id, icon: p.icon });
    const packView: View = {
      command,
      title: p.name,
      summary,
      layout: p.layout ?? "list",
      pack: p.id,
      sections,
      ...(p.badge ? { badge: p.badge } : {}),
      ...(p.files ? { files: p.files } : {}),
      ...(p.app ? { app: p.app } : {}),
    };
    if (p.page) pendingValidation.push({ view: packView, page: p.page });
    add(packView);
    add({ command: "packs info " + p.id, title: p.name, summary: p.about, layout: "directory", pack: p.id,
      sections: [{ title: "Current work", rows: rows.slice(0, 3) }] });
  }
  add({ command: "packs", title: "Packs", summary: "Explore the workspace", layout: "directory",
    sections: [{ title: "Available", rows: directory }] });
  const homeViews = home(views);
  for (const view of homeViews) add(view);
  if (!views.has("now") || !views.has("today")) throw new Error("Missing workspace pages");
  views.operations = buildOperations(
    activePacks.map((p) => ({ id: p.id, name: p.name, about: p.about })),
    homeViews.filter((v) => v.layout !== "detail").map((v) => ({ command: v.command, title: v.title, summary: v.summary })),
    activePacks.flatMap((p) => p.operations ?? []),
  );
  views.routes = routesFromOperations(views.operations);
  const extraSurfaceMounts = surfaceRenderers.size > 0 ? new Set(surfaceRenderers.keys()) : undefined;
  const refCheck = {
    isValidCommand: (cmd: string) => !!viewFor(views, cmd),
    ...(extraSurfaceMounts ? { extraSurfaceMounts } : {}),
  };
  for (const item of pendingValidation) {
    if (item.page) {
      item.view.blocks = validateBlocks(item.page.blocks, refCheck, `pack(${item.view.pack}).page.blocks`);
      if (item.page.actions) item.view.actions = validateActions(item.page.actions, `pack(${item.view.pack}).page.actions`);
    }
    if (item.entry) {
      const blocks: Block[] = [];
      if (item.entry.properties) {
        blocks.push({ kind: "properties", title: item.entry.group, fields: validateFields(item.entry.properties, refCheck, `entry(${item.entry.id}).properties`) });
      }
      if (item.entry.blocks) {
        blocks.push(...validateBlocks(item.entry.blocks, refCheck, `entry(${item.entry.id}).blocks`));
      }
      if (blocks.length > 0) item.view.blocks = blocks;
      if (item.entry.actions) item.view.actions = validateActions(item.entry.actions, `entry(${item.entry.id}).actions`);
    }
  }
  add({
    command: "help",
    title: "Commands",
    summary: "The dovre prefix is optional.",
    layout: "list",
    sections: helpSections(views.operations),
  });
  // Keep operation schemas comfortably inside the 32 KiB Rust/Wasm buffer.
  if (views.routes.join("\n").length + 1 + 3 * 256 > 8192) throw new RangeError("Canary command catalog too large");
  return views;
}

export type Workspace = ReturnType<typeof workspace>;

/** Only registered records are addressable. A limited list is local to this request. */
export function viewFor(
  views: ReadonlyMap<string, View> & { operations?: readonly OperationSpec[]; packResolvers?: ReadonlyMap<string, PackViewResolver> },
  command: string,
): View | undefined {
  const exact = views.get(command);
  if (exact) return exact;
  const words = command.split(" ");
  if (words[0] === "packs" && words.length >= 3) {
    const resolver = views.packResolvers?.get(words[1]);
    const base = views.get(`packs ${words[1]}`);
    if (resolver && base) {
      const resolved = resolver(command, base);
      if (resolved) return resolved;
    }
  }
  const parsed = parseCanonicalList(command, views.operations);
  if (!parsed) return;
  const source = views.get(parsed.packCommand);
  if (!source?.pack) return;
  if (parsed.limit === undefined) return { ...source, command };
  let remaining = parsed.limit;
  let total = 0;
  const sections = source.sections.flatMap(section => {
    total += section.rows.length;
    const rows = section.rows.slice(0, remaining);
    remaining -= rows.length;
    return rows.length ? [{ ...section, rows }] : [];
  });
  const summary = "Showing " + (parsed.limit - remaining) + " of " + total;
  return { ...source, command, sections, summary };
}

/** `viewFor`, plus what its pack reads on demand. A read that breaks leaves the view as it was, and says so. */
export async function openView(
  views: Parameters<typeof viewFor>[0] & {
    packLoaders?: ReadonlyMap<string, PackViewLoader>;
    surfaceRenderers?: ReadonlyMap<string, SurfaceRenderer>;
  },
  command: string,
): Promise<{ view?: View; problem?: string }> {
  const base = viewFor(views, command);
  const load = base?.pack && views.packLoaders?.get(base.pack);
  if (!base || !load) return { view: base };
  try {
    const opened = await load(command, base);
    if (!opened) return { view: base };
    const { blocks, actions } = opened.view;
    const extraSurfaceMounts = views.surfaceRenderers?.size ? new Set(views.surfaceRenderers.keys()) : undefined;
    return {
      ...opened,
      view: {
        ...opened.view,
        ...(blocks
          ? { blocks: validateBlocks(blocks, extraSurfaceMounts ? { extraSurfaceMounts } : undefined, `load(${base.pack}).blocks`) }
          : {}),
        ...(actions ? { actions: validateActions(actions, `load(${base.pack}).actions`) } : {}),
      },
    };
  } catch (err) {
    console.error(`load(${base.pack}) failed:`, err);
    const problem = "The latest details couldn't be read.";
    const note: Block = { kind: "properties", title: "Not up to date", fields: [{ label: "Latest", value: problem, tone: "bad" }] };
    const bare = !base.blocks && base.sections.length === 0;
    return { view: base.blocks || bare ? { ...base, blocks: [note, ...(base.blocks ?? [])] } : base, problem };
  }
}
