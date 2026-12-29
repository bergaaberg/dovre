/**
 * Loads packs from outside core for local live mode, from modules the person names themselves.
 * A module is run as code, so nothing is found by looking around for it.
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { AnyPack } from "../src/canary/contract.ts";

/** Paths in a setting, separated by commas. */
export const packPaths = (setting: string | undefined): string[] => (setting ?? "").split(",").map((p) => p.trim()).filter(Boolean);

const isPack = (p: unknown): p is AnyPack => {
  const d = p as Partial<AnyPack> | null;
  return typeof d === "object" && d !== null && typeof d.id === "string" && typeof d.name === "string" && typeof d.show === "function";
};

/** Each module exports `packs`, a list of `definePack` results. One that can't be used is a problem, not a stop. */
export async function loadOutsidePacks(paths: readonly string[], cwd = process.cwd()): Promise<{ packs: AnyPack[]; problems: string[] }> {
  const packs: AnyPack[] = [];
  const problems: string[] = [];
  for (const path of paths) {
    try {
      const found = ((await import(pathToFileURL(resolve(cwd, path)).href)) as { packs?: unknown }).packs;
      if (!Array.isArray(found) || !found.every(isPack)) throw new Error("it doesn't export `packs`, a list of packs made with `definePack`");
      packs.push(...found);
    } catch (err) {
      problems.push(`Packs in ${path} are left out: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { packs, problems };
}
