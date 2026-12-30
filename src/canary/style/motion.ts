/** Ink & Ridge. Every cue is decorative. The server owns the final text and state. */
export const MOTION_CSS = String.raw`
.cx canvas[data-ridge] { pointer-events: none; color: var(--cx-accent); border-color: var(--cx-muted); }
.cx canvas[data-ridge="offline"] { color: var(--cx-warn); }
.cx header strong, .cx-metric strong { position: relative; }
.cx canvas:is([data-ridge="breath"],[data-ridge="offline"]) { position: absolute; left: 0; top: 50%; transform: translateY(-50%); width: 28px; height: 28px; }
.cx header strong:has(canvas[data-ridge]) svg { visibility: hidden; }
.cx canvas[data-ridge="current"] { position: absolute; inset: 0 0 0 auto; height: 100%; width: 60%; }
.cx canvas[data-ridge="summit"] { display: block; width: 100%; height: clamp(76px,12vw,118px); margin-top: 8px; border-radius: var(--cx-radius-sm); background: var(--cx-raised); }
.cx .cx-badge:has(canvas[data-ridge="trail"]) { position: relative; }
.cx canvas[data-ridge="trail"] { position: absolute; top: calc(100% + 1px); left: 0; width: 100%; height: 12px; }
.cx [data-ridge="digit"] { display: inline-block; }
.cx .cx-stream-entry { position: relative; margin-inline-start: 10px; }
.cx .cx-stream-entry::before, .cx .cx-stream-entry::after { content: ""; position: absolute; background: var(--cx-edge); }
.cx .cx-stream-entry::before { width: 1px; left: -14px; top: -10px; bottom: -12px; }
.cx .cx-stream-entry:first-child::before { top: 18px; }
.cx .cx-stream-entry:last-child::before { bottom: calc(100% - 18px); }
.cx .cx-stream-entry::after { left: -17px; top: 15px; width: 7px; height: 7px; border-radius: 50%; background: var(--cx-accent); }
/* The theme switch: one short fade of the whole page, which can still be pressed under it. */
::view-transition { pointer-events: none; }
::view-transition-old(root), ::view-transition-new(root) { animation-duration: .18s; }
/* On its way to another page. It says so only when that takes a while: a line that flashes by is noise. */
.cx header, #cx-sheet .cx-tools { position: relative; }
.cx[data-going] header::after, #cx-sheet[aria-busy] .cx-tools::after { content: ""; position: absolute; z-index: 5; inset: auto 0 0; height: 2px; pointer-events: none; background: linear-gradient(90deg, transparent, var(--cx-accent), transparent) 0 0 / 40% 100% no-repeat color-mix(in srgb, var(--cx-accent) 22%, transparent); animation: cx-late .2s .25s backwards; }
@media (prefers-reduced-motion: no-preference) {
  .cx[data-going] header::after, #cx-sheet[aria-busy] .cx-tools::after { animation: cx-late .2s .25s backwards, cx-going 1.2s ease-in-out infinite; }
  .cx .cx-stream-entry[data-ridge="trail"]::after { animation: cx-trail .65s cubic-bezier(.2,.75,.22,1); }
  .cx [data-ridge="beacon"] { position: relative; }
  .cx [data-ridge="beacon"]::after { content: ""; position: absolute; inset: -1px; border: 1.5px solid currentColor; border-radius: inherit; animation: cx-beacon 1.15s ease-out forwards; }
}
@keyframes cx-late { from { opacity: 0; } }
@keyframes cx-going { from { background-position: -70% 0; } to { background-position: 170% 0; } }
@keyframes cx-trail { from { transform: translateY(-24px); opacity: 0; } 65% { box-shadow: 0 0 0 5px var(--cx-accent-wash); } }
@keyframes cx-beacon { 0% { opacity: 0; } 20% { opacity: 1; } 100% { inset: -14px; opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .cx[data-going] header::after, #cx-sheet[aria-busy] .cx-tools::after { background: var(--cx-accent); opacity: .7; }
  .cx canvas[data-ridge] { display: none; }
  .cx header strong:has(canvas[data-ridge]) svg { visibility: visible; }
}
`;
