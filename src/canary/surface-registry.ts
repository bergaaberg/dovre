/**
 * Pluggable SSR surface renderer registry for canary pack attachments (#723).
 * Packs register custom mount renderers (e.g. "sql", "parquet") without modifying core.
 */
import type { Child } from "../ui/kit.ts";
import type { SurfaceBlock } from "./blocks.ts";
import type { CommandEngine } from "./resolve.ts";

export const SURFACE_MOUNT_ID_RE = /^[a-z][a-z0-9-]{1,23}$/;

export type SurfaceRenderer = (block: SurfaceBlock, engine?: CommandEngine) => Child | undefined;

export type SurfaceRegistry = {
  register(mount: string, renderer: SurfaceRenderer): void;
  render(block: SurfaceBlock, engine?: CommandEngine): Child | undefined;
  mounts(): ReadonlySet<string>;
  has(mount: string): boolean;
};

export function createSurfaceRegistry(
  initial?: Readonly<Record<string, SurfaceRenderer>> | ReadonlyMap<string, SurfaceRenderer>,
): SurfaceRegistry {
  const map = new Map<string, SurfaceRenderer>();

  const register = (mount: string, renderer: SurfaceRenderer): void => {
    if (!SURFACE_MOUNT_ID_RE.test(mount)) {
      throw new Error(`Invalid surface mount id "${mount}"`);
    }
    map.set(mount, renderer);
  };

  if (initial instanceof Map) {
    for (const [k, v] of initial) register(k, v);
  } else if (initial) {
    for (const [k, v] of Object.entries(initial)) register(k, v);
  }

  return {
    register,
    render: (block, engine) => map.get(block.mount)?.(block, engine),
    mounts: () => new Set(map.keys()),
    has: (mount) => map.has(mount),
  };
}
