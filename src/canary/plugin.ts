/**
 * Unified Plugin contract for Dovre 2.0 (#725).
 *
 * A Plugin can supply SSR surface renderers (e.g. markdown, diff, terminal, sql, parquet),
 * sidebar packs (with optional standalone Wasm engines), or both — without bloating core.
 */
import type { Pack } from "./pack.ts";
import { createSurfaceRegistry, type SurfaceRegistry, type SurfaceRenderer } from "./surface-registry.ts";

export type PluginContext = {
  viewer?: string;
  now: number;
};

export type Plugin = {
  id: string;
  /** SSR surface mount renderers contributed by this plugin (e.g. "markdown", "diff", "sql"). */
  surfaces?: Readonly<Record<string, SurfaceRenderer>>;
  /** Optional pack factories contributed by this plugin. */
  packs?: (ctx: PluginContext) => readonly Pack[];
};

export function composePlugins(plugins?: readonly Plugin[]): {
  surfaces: SurfaceRegistry;
  packsFor(ctx: PluginContext): Pack[];
} {
  const surfaces = createSurfaceRegistry();
  const packFactories: ((ctx: PluginContext) => readonly Pack[])[] = [];
  for (const plugin of plugins ?? []) {
    if (plugin.surfaces) {
      for (const [mount, renderer] of Object.entries(plugin.surfaces)) {
        surfaces.register(mount, renderer);
      }
    }
    if (plugin.packs) packFactories.push(plugin.packs);
  }
  return {
    surfaces,
    packsFor: (ctx) => packFactories.flatMap((fn) => fn(ctx)),
  };
}
