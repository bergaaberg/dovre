/**
 * Thin core SurfaceBlock renderer (#725).
 * Delegates SSR rendering to registered plugin `SurfaceRegistry` renderers and
 * falls back cleanly to escaped `<pre class="cx-surface-fallback">` otherwise.
 */
import { html } from "../html.ts";
import type { Child } from "../ui/kit.ts";
import type { SurfaceBlock } from "./blocks.ts";
import type { CommandEngine } from "./resolve.ts";
import type { SurfaceRegistry } from "./surface-registry.ts";

export function renderSurface(
  block: SurfaceBlock,
  engine?: CommandEngine,
  surfaces?: SurfaceRegistry,
): Child {
  const custom = surfaces?.render(block, engine);
  if (custom !== undefined) return custom;
  const propsJson = block.props ? JSON.stringify(block.props) : "{}";
  return html`<div class="cx-surface" data-surface-mount="${block.mount}" data-surface-id="${block.id}" data-surface-props="${propsJson}">
    <div class="cx-surface-head"><span class="cx-surface-badge">${block.mount}</span></div>
    <pre class="cx-surface-fallback">${block.fallback}</pre>
  </div>`;
}
