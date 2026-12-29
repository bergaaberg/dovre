/**
 * The Soft controls: rounded tints of the ink, no borders. One filled button per place at most
 * (`primary`); `danger` is tinted red. A button that asks first is a `summary`, and takes the tone
 * of the button inside it.
 */

/** Actions as one grouped list, a row each: a record's menu, and a few actions on a phone. */
const rows = (list: string) => String.raw`
${list} { flex-direction: column; flex-wrap: nowrap; align-items: stretch; gap: 0; border-radius: var(--cx-radius); background: var(--cx-fill); overflow: hidden; }
${list} .cx-action-form { display: block; }
${list} .cx-action-form + .cx-action-form { border-top: 1px solid var(--cx-line); }
${list} .cx-action-form > label { display: flex; padding: 10px 18px 6px; }
${list} :is(.cx-action-form > button, summary) { display: flex; justify-content: flex-start; width: 100%; min-height: 48px; padding: 0 18px; border-radius: 0; background: none; color: var(--cx-ink); }
${list} :is(.cx-action-form > button.primary, details:has(button.primary) > summary) { color: var(--cx-accent); }
${list} :is(.cx-action-form > button.danger, details:has(button.danger) > summary) { color: var(--cx-bad); }
${list} :is(.cx-action-form > button, summary):hover { background: var(--cx-fill); }
${list} :is(button, summary):focus-visible { outline-offset: -2px; }
${list} .confirm-body { position: static; width: auto; margin: 0; padding: 10px 18px 16px; background: none; box-shadow: none; }`;

export const CONTROLS_CSS = String.raw`
.cx-rex { margin: 18px 0 26px; }
.cx-rex form { flex-wrap: wrap; gap: 10px; }
.cx-rex :is(button, summary) {
  display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 36px; padding: 0 16px; border: 0; border-radius: 999px;
  background: var(--cx-tint); color: var(--cx-ink); font: 550 14px/1.2 var(--cx-sans); white-space: nowrap; cursor: pointer; user-select: none;
}
.cx-rex summary { list-style: none; }
.cx-rex summary::-webkit-details-marker { display: none; }
.cx-rex :is(button, summary):hover, .cx-rex details[open] > summary { background: var(--cx-tint-strong); }
.cx-rex :is(button.primary, details:where(:not(.cx-act-menu)):has(button.primary) > summary) { background: var(--cx-accent); color: var(--cx-accent-ink); }
.cx-rex :is(button.primary, details:where(:not(.cx-act-menu)):has(button.primary) > summary):hover { background: color-mix(in srgb, var(--cx-accent) 88%, var(--cx-ink)); }
.cx-rex :is(button.danger, details:where(:not(.cx-act-menu)):has(button.danger) > summary) { background: var(--cx-bad-wash); color: var(--cx-bad); }
.cx-rex :is(button.danger, details:where(:not(.cx-act-menu)):has(button.danger) > summary):hover { background: color-mix(in srgb, var(--cx-bad) 20%, transparent); }
.cx :is(.cx-rex, .cx-actions) :focus-visible { outline-offset: 2px; }
.cx .cx-rex p { display: block; font: 15px/1.5 var(--cx-sans); color: inherit; margin: 0 0 12px; }
.cx .cx-rex p.cx-tone-ok { color: var(--cx-ok); }
.cx .cx-rex p.cx-tone-bad { color: var(--cx-bad); }
.cx-rex details { position: relative; min-width: 0; }
.cx-rex .confirm-body { position: absolute; z-index: 5; top: calc(100% + 6px); left: 0; width: min(340px,78vw); padding: 16px; border-radius: var(--cx-radius); background: var(--cx-raised); box-shadow: 0 0 0 1px var(--cx-line), var(--cx-shadow); }
/* Beside its list a record scrolls on its own, which would cut a floating question off at its edge: there it opens in the flow. */
.cx-inspect .cx-rex .confirm-body { position: static; width: auto; max-width: 340px; margin-top: 8px; padding: 12px 0 0; background: none; box-shadow: none; }
.cx-inspect :is(.cx-actions, .cx-action-form):has(details[open]) { align-items: flex-start; }
.cx-rex details { scroll-margin-block: 24px; }
.cx-rex .confirm-body p { font-size: 14px; }
.cx-drop { margin: 18px 0; border: 1.5px dashed var(--cx-line); border-radius: var(--cx-radius); background: var(--cx-fill); }
.cx-drop label { position: relative; display: block; padding: 22px 18px; font: 500 15px/1.5 var(--cx-sans); color: var(--cx-ink); text-align: center; cursor: pointer; }
.cx-drop input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.cx-drop u { color: var(--cx-accent); text-underline-offset: 3px; }
.cx .cx-drop p { display: block; margin: 0; padding: 0 18px 16px; font: 14px/1.5 var(--cx-sans); color: var(--cx-muted); text-align: center; }
.cx .cx-drop p:empty { display: none; }
.cx .cx-drop p.cx-tone-bad { color: var(--cx-bad); }
.cx-drop[data-over], .cx-drop:focus-within { border-color: var(--cx-accent); }
.cx-drop[data-over] { background: var(--cx-accent-wash); }
.cx-drop[aria-busy] label { opacity: .6; cursor: progress; }
/* What a pack draws itself. The box holds it in: what's fixed or too wide stays here. Its own styles come later and win over these. */
.cx-app { margin: 18px 0; contain: layout; overflow-x: clip; }
.cx-app[data-covers]:not([data-failed]) ~ .cx-app-blocks { display: none; }
/* Nothing draws there without scripts, so what it covers is all there is. */
@media (scripting: none) { .cx-app[data-covers]:not([data-failed]) ~ .cx-app-blocks { display: block; } }
.cx .cx-app-note { margin: 18px 0; font: 400 14px/1.5 var(--cx-sans); }
:where(.cx-app) button { display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 36px; padding: 0 16px; border: 0; border-radius: 999px; background: var(--cx-tint); color: var(--cx-ink); font: 550 14px/1.2 var(--cx-sans); }
:where(.cx-app) button:where(:hover) { background: var(--cx-tint-strong); }
:where(.cx-app) button:where(.primary) { background: var(--cx-accent); color: var(--cx-accent-ink); }
:where(.cx-app) button:where(.danger) { background: var(--cx-bad-wash); color: var(--cx-bad); }
:where(.cx-app) button:where(:disabled) { opacity: .6; cursor: default; }
:where(.cx-app) :is(input, select, textarea):where(:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file])) { max-width: 100%; min-height: 36px; padding: 6px 14px; border: 0; border-radius: 12px; background: var(--cx-fill); color: var(--cx-ink); font: 400 14px var(--cx-sans); }
:where(.cx-app) textarea { padding: 12px 14px; font: 400 15px/1.5 var(--cx-sans); }
:where(.cx-app) option { background: var(--cx-raised); color: var(--cx-ink); }
:where(.cx-app) ::placeholder { color: var(--cx-muted); opacity: 1; }
.cx-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.cx-action-form { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.cx-action-form[aria-busy] :is(button, summary) { opacity: .6; cursor: progress; }
.cx-action-form:has(textarea) { flex: 1 1 100%; }
.cx-action-field, .cx .cx-rex label { display: inline-flex; align-items: center; gap: 8px; padding: 0; border: 0; font: 500 13px var(--cx-sans); color: var(--cx-muted); white-space: nowrap; }
.cx .cx-rex .cx-action-long { display: flex; flex: 1 1 100%; flex-direction: column; align-items: stretch; white-space: normal; }
.cx-rex :is(input[type="text"], select, textarea) { min-height: 36px; padding: 6px 14px; border: 0; border-radius: 12px; background: var(--cx-fill); color: var(--cx-ink); font: 400 14px var(--cx-sans); }
.cx-rex select option { background: var(--cx-raised); color: var(--cx-ink); }
.cx-rex textarea { width: 100%; padding: 12px 14px; font: 400 15px/1.5 var(--cx-sans); resize: vertical; }
.cx-rex ::placeholder { color: var(--cx-muted); opacity: 1; }
.cx input[type="checkbox"] { width: 16px; height: 16px; margin: 0; accent-color: var(--cx-accent); }

.cx-act-menu { max-width: 420px; }
.cx-act-menu > summary::after { content: "▾"; color: var(--cx-muted); }
.cx-act-menu[open] > summary::after { content: "▴"; }
.cx-act-menu > .cx-actions { margin-top: 8px; }
${rows(".cx .cx-rex .cx-act-menu > .cx-actions")}

.cx-tabs-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin: 12px 0; }
.cx .cx-tab { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 6px 14px; border-radius: 999px; font: 500 14px var(--cx-sans); color: var(--cx-muted); text-decoration: none; white-space: nowrap; }
.cx .cx-tab:hover { background: var(--cx-fill); color: var(--cx-ink); }
.cx .cx-tab[aria-current="page"] { background: var(--cx-accent-wash); color: var(--cx-accent); }
.cx .cx-tab-count { display: inline; font: 500 12px var(--cx-sans); color: inherit; font-variant-numeric: tabular-nums; }

.cx-badge, .cx-surface-badge, .cx-nav-count, .cx-status-pill { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; background: var(--cx-fill); color: var(--cx-ink); font: 500 12px/1.4 var(--cx-sans); font-variant-numeric: tabular-nums; white-space: nowrap; }
.cx-surface-badge, .cx-nav-count, .cx-status-pill { color: var(--cx-muted); }
.cx-nav-count, .cx-status-pill { margin-left: auto; flex: none; padding: 1px 8px; font-size: 11px; }
:is(.cx-badge.cx-tone-ok, [data-tone="ok"]:is(.cx-nav-count, .cx-status-pill)) { color: var(--cx-ok); background: var(--cx-ok-wash); }
:is(.cx-badge.cx-tone-warn, [data-tone="warn"]:is(.cx-nav-count, .cx-status-pill)) { color: var(--cx-warn); background: var(--cx-warn-wash); }
:is(.cx-badge.cx-tone-bad, [data-tone="bad"]:is(.cx-nav-count, .cx-status-pill)) { color: var(--cx-bad); background: var(--cx-bad-wash); }
:is(.cx-badge.cx-tone-accent, [data-tone="accent"]:is(.cx-nav-count, .cx-status-pill)) { color: var(--cx-accent); background: var(--cx-accent-wash); }

/* On a phone a few actions are one grouped list, a row each; beside something to write they stay buttons. */
@media(max-width: 760px) {
  .cx-rex :is(button, summary) { min-height: 46px; font-size: 16px; }
  .cx-rex :is(input[type="text"], select, textarea) { min-height: 46px; font-size: 16px; }
  .cx-rex .confirm-body { position: static; width: auto; margin-top: 8px; box-shadow: none; }
  :where(.cx-app) button, :where(.cx-app) :is(input, select, textarea):where(:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file])) { min-height: 46px; font-size: 16px; }
  .cx-tabs-bar { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; margin-inline: calc(var(--cx-pad) * -1); padding-inline: var(--cx-pad); }
  .cx .cx-tab { flex: none; min-height: 44px; font-size: 15px; }
  ${rows(".cx .cx-rex .cx-actions:not(:has(label))")}
}
`;
