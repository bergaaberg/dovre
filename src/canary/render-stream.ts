/**
 * Pure escaped Workspace HTML renderer for declarative `stream` blocks (#676).
 * Zero `raw()`, zero inline `style="…"`.
 */
import { html } from "../html.ts";
import type { Child } from "../ui/kit.ts";
import type { StreamBlock, StreamStatus, Tone } from "./blocks.ts";

function toneClass(tone?: Tone): string {
  return tone && tone !== "neutral" ? `cx-tone-${tone}` : "";
}

const STATUS_LABEL: Record<StreamStatus, string> = {
  live: "Live",
  idle: "Idle",
  ended: "Ended",
  unknown: "Unknown",
};

const STATUS_TONE: Record<StreamStatus, Tone> = {
  live: "accent",
  idle: "ok",
  ended: "neutral",
  unknown: "neutral",
};

/** Letters between people, in reading order. */
function renderThread(block: StreamBlock): Child {
  return html`<div class="cx-thread">${block.entries.map((entry) => html`<article class="cx-letter" data-role="${entry.role}">
    <header><strong>${entry.label ?? entry.role}</strong>${entry.timestamp ? html`<small>${entry.timestamp}</small>` : ""}</header>
    <div class="cx-letter-text">${entry.text}</div>
  </article>`)}</div>`;
}

export function renderStream(block: StreamBlock): Child {
  if (block.variant === "thread") return renderThread(block);
  const status = block.status ?? "idle";
  return html`<div class="cx-stream">
    <div class="cx-stream-head">
      <span class="cx-stream-status cx-badge ${toneClass(STATUS_TONE[status])}">${STATUS_LABEL[status]}</span>
      <small>${block.entries.length} ${block.entries.length === 1 ? "turn" : "turns"}</small>
    </div>
    <div class="cx-stream-log" data-stream-id="${block.id}" role="log" aria-live="polite" tabindex="0">
      ${block.entries.length === 0
        ? html`<div class="cx-empty">${block.empty ?? "No output yet."}</div>`
        : block.entries.map((entry) => html`<article class="cx-stream-entry" data-role="${entry.role}" data-turn="${entry.id}">
            <div class="cx-stream-meta">
              <strong class="${toneClass(entry.tone)}">${entry.label ?? entry.role}</strong>
              ${entry.timestamp ? html`<small>${entry.timestamp}</small>` : ""}
            </div>
            <pre class="cx-stream-text">${entry.text}</pre>
          </article>`)}
    </div>
  </div>`;
}
