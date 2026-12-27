export const MOBILE_CSS = String.raw`
@media(max-width: 860px) {
  .cx-frame { display: block; }
  .cx aside { padding: 4px 10px; border: 0; }
  .cx aside nav { display: flex; flex-wrap: wrap; }
  .cx aside small, .cx aside a:nth-of-type(n+4) { display: none; }
  .cx aside a { padding: 8px; gap: 5px; }
}
@media(max-width: 650px) {
  .cx header { padding: 6px 10px; gap: 4px; }
  .cx header strong { font-size: 20px; gap: 4px; }
  .cx header small { display: none; }
  .cx header a { padding: 8px; font-size: 13px; }
  .cx-hero { padding: 24px 0 12px; }
  .cx .cx-ridge { width: 42%; height: 70%; top: 0; }
  .cx-split, .cx-directory { display: block; }
  .cx-directory[data-selected="false"] article, .cx-directory[data-selected="true"] > .cx-rows { display: none; }
  .cx-directory article > a:first-child { display: flex; margin-bottom: 12px; }
  .cx .cx-term { font-size: 13px; }
}
@media(max-width: 780px) {
  #cx-find span, #cx-find kbd { display: none; }
  .cx header button { min-width: 40px; min-height: 44px; }
}
@media(max-width: 400px) {
  .cx header strong svg { display: none; }
  .cx header a { padding: 6px; }
  .cx header { padding: 6px; }
  .cx-metrics { grid-template-columns: 1fr; }
}
@media(min-width: 1440px) {
  .cx-inspect:has(.cx-board) { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
  .cx-inspect .cx-board { grid-template-columns: repeat(3,minmax(0,1fr)); align-items: start; }
  .cx-inspect .cx-board svg { display: none; }
}
.cx-tabs, .cx .cx-open-term, .cx-switch-title, #cx-jump button span:last-child { display: none; }
@media(max-width: 760px) {
  .cx-line > span { display: block; }
  .cx-output p { display: block; margin-left: 0; }
  .cx-prompt nav small { display: none; }
  .cx-prompt nav { justify-content: space-between; gap: 0; }
  .cx-prompt nav a { padding: 6px; min-height: 42px; }
  .cx-term a.cx-line { min-height: 44px; }
  .cx-prompt input::placeholder { font-size: 12px; }
  .cx-col-secondary { display: none; }
  .cx-columns { grid-template-columns: 1fr; }
  .cx-metrics { grid-template-columns: repeat(2,minmax(0,1fr)); gap: 10px; }
  .cx-props { grid-template-columns: minmax(96px,max-content) minmax(0,1fr); }
  /* A label and its input share the row, however narrow. */
  .cx-rex .cx-action-form, .cx-rex .cx-action-field { max-width: 100%; }
  .cx-rex .cx-action-field input[type="text"] { flex: 1; min-width: 0; }
  .cx-assist-wrap .cx-assist-input { font-size: 16px; }
  .cx-assist-ribbon { flex-direction: row; flex-wrap: nowrap; max-height: none; overflow-x: auto; overflow-y: hidden; scroll-snap-type: x proximity; -webkit-overflow-scrolling: touch; gap: 6px; padding: 6px; }
  .cx-assist-wrap .cx-assist-opt { flex: none; width: auto; min-height: 44px; padding: 8px 12px; background: var(--cx-fill); scroll-snap-align: start; }
  .cx-assist-tools { flex-wrap: nowrap; overflow-x: auto; -webkit-overflow-scrolling: touch; padding-bottom: 2px; }
  .cx-assist-key { flex: none; min-height: 44px; padding: 8px 12px; font-size: 13px; }
  .cx-inspect { display: block; }
  .cx-inspect > :first-child { display: none; }
  .cx .cx-step { flex-wrap: wrap; gap: 4px; margin-top: 8px; font-size: 14px; }
  .cx-step [data-return] { flex-basis: 100%; }
  .cx-step small { margin: 0 auto; }
  .cx { --tab-height: calc(70px + env(safe-area-inset-bottom)); }
  .cx header { padding: calc(4px + env(safe-area-inset-top)) 16px 4px; background: none; }
  .cx header strong { font-size: 22px; gap: 6px; }
  .cx header strong svg { display: block; width: 25px; }
  .cx header nav, .cx header small, #cx-shortcuts, .cx-frame aside, .cx-prompt nav { display: none; }
  .cx header #cx-find { background: none; justify-content: center; min-width: 44px; }
  .cx-frame { min-height: 0; padding-bottom: var(--tab-height); }
  .cx-hero { padding: 12px 0 14px; }
  .cx-hero > small { font-size: 11px; }
  .cx-hero a { min-height: 44px; }
  .cx-hero h1 { font-size: 36px; }
  .cx-hero .cx-ridge { width: 46%; top: 0; right: -5%; }
  .cx section { margin: 12px 0 22px; }
  .cx section h2 { font-size: 21px; }
  .cx-rows > :is(div,a) { padding: 11px 0; gap: 12px; }
  .cx-inspect .cx-rows a[aria-current] { padding-inline: 12px; }
  .cx-timeline .cx-rows::before { left: 18px; }
  .cx-rows a::after, .cx-pack-links a::after { content: "›"; margin-left: auto; font: 21px system-ui; color: var(--cx-muted); }
  .cx-rows svg, .cx-pack-links svg { width: 36px; height: 36px; padding: 9px; border-radius: 50%; background: var(--cx-tint); }
  .cx-split, .cx-directory { display: block; }
  .cx-directory[data-selected="false"] article, .cx-directory[data-selected="true"] > .cx-rows { display: none; }
  .cx-directory article > a:first-child { display: flex; margin-bottom: 8px; }
  .cx-board { grid-template-columns: 1fr; gap: 12px; }
  .cx-board .cx-rows a { padding: 12px 14px; }
  .cx-board section { margin: 0; }
  .cx-tabs {
    display: grid; grid-template-columns: repeat(5, minmax(0,1fr)); position: fixed; bottom: 0; inset-inline: 0; z-index: 2;
    height: var(--tab-height); padding: 6px 5px calc(7px + env(safe-area-inset-bottom)); background: var(--cx-surface);
  }
  .cx-tabs a, .cx-tabs button {
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; font: 500 11px/1.1 var(--cx-sans);
    color: var(--cx-muted); background: transparent; border: 0; border-radius: 14px; padding: 2px; min-width: 0;
  }
  .cx-tabs a[aria-current] { font-weight: 650; }
  .cx-tabs svg { color: inherit; width: 22px; height: 22px; }
  #cx-switch { color: var(--cx-accent); font-weight: 650; gap: 2px; }
  #cx-switch svg { width: 34px; height: 34px; background: var(--cx-accent); color: var(--cx-accent-ink); padding: 5px; border-radius: 50%; }
  .cx[data-terminal="true"] { grid-template-rows: auto minmax(0,1fr) auto; }
  .cx[data-terminal="true"] .cx-tabs { position: static; }
  .cx[data-terminal="true"] [data-mode] { background: var(--cx-accent-wash); color: var(--cx-accent); font-size: clamp(10px,2.7vw,11px); }
  .cx-prompt { padding: 8px 0; }
  .cx-prompt button { min-height: 44px; }
  .cx .cx-term section h2 { font-size: 12px; padding-bottom: 0; }
  .cx .cx-term .cx-step { flex-wrap: nowrap; }
  .cx .cx-term .cx-step [data-return] { flex-basis: auto; }
  .cx .cx-term .cx-step span { padding-inline: 4px; }
  html:has(.cx dialog[open]) { overflow: hidden; }
  .cx :is(#cx-sheet,#cx-jump) {
    width: 100%; max-width: none; margin: auto 0 0; border: 0; max-height: 90dvh; border-radius: 24px 24px 0 0;
    overscroll-behavior: contain; padding: 0;
  }
  .cx :is(#cx-sheet,#cx-jump) > div { padding: 10px 20px calc(18px + env(safe-area-inset-bottom)); }
  .cx :is(#cx-sheet,#cx-jump) > div::before { content: ""; display: block; margin: 0 auto 8px; width: 40px; height: 4px; background: var(--cx-edge); border-radius: 4px; }
  .cx :is(#cx-sheet,#cx-jump) .cx-tools button { min-width: 44px; min-height: 44px; justify-content: center; font-size: 15px; }
  .cx-switch-title, #cx-jump button span:last-child { display: block; }
  #cx-jump button span:first-child, #cx-results kbd { display: none; }
  #cx-jump .cx-tools { background: var(--cx-fill); border-radius: 999px; margin-top: 12px; padding: 3px 4px 3px 16px; }
  #cx-jump .cx-tools button { background: transparent; }
  .cx-inspect:has(> :only-child) > :first-child { display: block; }
  #cx-sheet h2 { font-size: 23px; }
  #cx-sheet .cx-tools, #cx-jump .cx-switch-title { touch-action: none; user-select: none; }
  #cx-sheet article { margin-top: 16px; }
  #cx-sheet h1 { font-size: 30px; margin: 14px 0 8px; }
  #cx-sheet article p + p { padding-top: 8px; color: inherit; font-size: 16px; line-height: 1.55; }
  #cx-sheet .cx-open-term { display: flex; justify-content: center; background: var(--cx-tint); color: inherit; margin: 18px 0 6px; border-radius: 999px; font-weight: 600; }
  #cx-sheet .cx-open-term svg { color: inherit; }
  #cx-sheet .cx-step { flex-wrap: nowrap; border: 0; padding: 0; margin-bottom: 0; color: var(--cx-accent); }
  #cx-sheet [data-return] { display: none; }
}
@media(max-height: 500px) {
  .cx header { padding-block: 4px; }
  .cx-hero { padding-block: 10px; }
  .cx-inspect article { padding: 14px; }
  .cx-prompt { padding-block: 6px; }
  .cx dialog { max-height: 92dvh; }
  #cx-complete { max-height: 28dvh; }
  .cx .cx-tabs { height: calc(54px + env(safe-area-inset-bottom)); padding-block: 4px; }
}
`;
