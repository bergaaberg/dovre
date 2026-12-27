/**
 * Host-owned HTML renderer for declarative `SurfaceBlock` mount points (#692).
 * Zero `raw()`, zero inline `style="…"`; ships escaped JSON props and an accessible text fallback.
 */
import { html } from "../html.ts";
import type { Child } from "../ui/kit.ts";
import type { SurfaceBlock } from "./blocks.ts";

export function renderSurface(block: SurfaceBlock): Child {
  const propsJson = block.props ? JSON.stringify(block.props) : "{}";
  return html`<div class="cx-surface" data-surface-mount="${block.mount}" data-surface-id="${block.id}" data-surface-props="${propsJson}">
    <div class="cx-surface-head"><span class="cx-surface-badge">${block.mount}</span></div>
    <pre class="cx-surface-fallback">${block.fallback}</pre>
  </div>`;
}
