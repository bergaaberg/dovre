/**
 * KV-persisted viewer shell preferences (`skin` and `activeRepo`) (#686).
 * Type-only dependencies so `workerd` bundling stays clean.
 */
import { scopedKv, type CanaryKv } from "./persistence.ts";
import { normalizeSkin, type CanarySkin } from "./view.ts";

export type ShellPrefsData = {
  skin?: CanarySkin;
  activeRepo?: string;
};

const REPO_RE = /^[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+$/i;

function keyFor(viewer?: string): string {
  const clean = (viewer ?? "").trim().toLowerCase().slice(0, 120);
  return `viewer:${clean || "local"}`;
}

export function createShellPrefs(kv: CanaryKv) {
  const store = scopedKv(kv, "shell");

  async function get(viewer?: string): Promise<ShellPrefsData> {
    const raw = await store.get(keyFor(viewer));
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const out: ShellPrefsData = {};
      if (parsed.skin === "editorial" || parsed.skin === "workbench") out.skin = normalizeSkin(parsed.skin);
      if (typeof parsed.activeRepo === "string" && REPO_RE.test(parsed.activeRepo)) {
        out.activeRepo = parsed.activeRepo.toLowerCase();
      }
      return out;
    } catch {
      return {};
    }
  }

  async function set(viewer: string | undefined, patch: ShellPrefsData): Promise<ShellPrefsData> {
    const current = await get(viewer);
    const next: ShellPrefsData = { ...current };
    if (patch.skin === "editorial" || patch.skin === "workbench") next.skin = patch.skin;
    if (patch.activeRepo && REPO_RE.test(patch.activeRepo)) next.activeRepo = patch.activeRepo.toLowerCase();
    await store.put(keyFor(viewer), JSON.stringify(next));
    return next;
  }

  return { get, set };
}

export type ShellPrefs = ReturnType<typeof createShellPrefs>;
