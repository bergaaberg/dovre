/** Private read models for trusted canary adapters. No pack markup or command handlers. */
import type { IconName } from "../ui/icons.ts";
import {
  type ActionDescriptor,
  type Block,
  type FieldValue,
  type LeafBlock,
  type PackPage,
  blocksToSections,
  validateActions,
  validateBlocks,
  validateFields,
} from "./blocks.ts";

export type Row = { title: string; note: string; command?: string; icon?: IconName };
type Section = { title: string; rows: Row[] };
export type View = {
  command: string;
  title: string;
  summary: string;
  layout: "overview" | "directory" | PackLayout | "detail";
  sections: Section[];
  pack?: string;
  blocks?: Block[];
  actions?: ActionDescriptor[];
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
export type CanaryPack = {
  id: string;
  name: string;
  icon: IconName;
  about: string;
  entries: Entry[];
  layout?: PackLayout;
  shortcut?: string;
  summary?: string;
  page?: PackPage;
};

export function workspace(label: string, packs: CanaryPack[],
  home: (views: ReadonlyMap<string, View>) => View[]) {
  if (!packs.length) throw new Error("A workspace needs a pack");
  const views = Object.assign(new Map<string, View>(), {
    label, routes: [] as string[], jumps: new Map([["now", "h"], ["today", "y"], ["packs", "x"]]),
  });
  const add = (v: View) => {
    if (v.command.length > 250 || views.has(v.command) || !/^[a-zA-Z0-9-]+(?: [a-zA-Z0-9-]+)*$/.test(v.command)) throw new Error("Invalid canary command");
    views.set(v.command, v);
    if (v.layout !== "detail") views.routes.push(v.command);
  };
  const directory: Row[] = [];
  const pendingValidation: { view: View; page?: PackPage; entry?: Entry }[] = [];
  for (const p of packs) {
    const command = "packs " + p.id;
    if ((command + " list --limit 100").length > 250 || !/^[a-z][a-z0-9-]*$/.test(p.id) || p.id === "info") throw new Error("Invalid pack id");
    if (p.shortcut !== undefined) {
      if (!/^[a-z]$/.test(p.shortcut) || [...views.jumps.values()].includes(p.shortcut)) throw new Error("Invalid pack shortcut");
      views.jumps.set(command, p.shortcut);
    }
    views.routes.push(command + " show <id>", command + " list", command + " list --limit <limit>");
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
    const packView: View = { command, title: p.name, summary, layout: p.layout ?? "list", pack: p.id, sections };
    if (p.page) pendingValidation.push({ view: packView, page: p.page });
    add(packView);
    add({ command: "packs info " + p.id, title: p.name, summary: p.about, layout: "directory", pack: p.id,
      sections: [{ title: "Current work", rows: rows.slice(0, 3) }] });
  }
  add({ command: "packs", title: "Packs", summary: "Explore the workspace", layout: "directory",
    sections: [{ title: "Available", rows: directory }] });
  for (const view of home(views)) add(view);
  if (!views.has("now") || !views.has("today")) throw new Error("Missing workspace pages");
  const refCheck = { isValidCommand: (cmd: string) => !!viewFor(views, cmd) };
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
  add({ command: "help", title: "Commands", summary: "The dovre prefix is optional.", layout: "list",
    sections: [
      { title: "Pack commands", rows: packs.map(p => ({
        title: "dovre packs " + p.id + " list --limit 5", note: "Limit 1–100 · Open a record with packs " + p.id + " show <id>",
      })) },
      { title: "Available commands", rows: [...views.values()].filter(v => v.layout !== "detail")
        .map(v => ({ title: "dovre " + v.command, note: v.title, command: v.command })) },
    ] });
  // Leave room for any 256-character input, including multi-byte UTF-8.
  if (views.routes.join("\n").length + 1 + 3 * 256 > 8192) throw new RangeError("Canary command catalog too large");
  return views;
}

export type Workspace = ReturnType<typeof workspace>;

/** Only registered records are addressable. A limited list is local to this request. */
export function viewFor(views: ReadonlyMap<string, View>, command: string): View | undefined {
  const exact = views.get(command);
  if (exact) return exact;
  const match = /^(packs [a-z][a-z0-9-]*) list(?: --limit ([1-9][0-9]?|100))?$/.exec(command);
  if (!match) return;
  const source = views.get(match[1]);
  if (!source?.pack) return;
  if (!match[2]) return { ...source, command };
  let remaining = Number(match[2]);
  let total = 0;
  const sections = source.sections.flatMap(section => {
    total += section.rows.length;
    const rows = section.rows.slice(0, remaining);
    remaining -= rows.length;
    return rows.length ? [{ ...section, rows }] : [];
  });
  const summary = "Showing " + (Number(match[2]) - remaining) + " of " + total;
  return { ...source, command, sections, summary };
}
