export const SHELL_CSS = String.raw`
.cx a { display: flex; align-items: center; gap: 10px; padding: 10px 12px; text-decoration: none; border-radius: var(--cx-radius-sm); min-height: 44px; }
.cx a:hover, .cx a[aria-current] { background: var(--cx-accent-wash); color: var(--cx-accent); }
.cx svg { width: 19px; height: 19px; flex: none; color: var(--cx-accent); }
.cx header, .cx header strong, .cx header nav, .cx form { display: flex; align-items: center; gap: 10px; }
.cx header { border-bottom: 1px solid var(--cx-edge); padding: 8px 24px; flex-wrap: wrap; row-gap: 6px; }
.cx header :is(strong, button, a, select) { white-space: nowrap; flex-shrink: 0; }
.cx header strong { font: 600 24px var(--cx-display); letter-spacing: -.8px; }
.cx[data-skin="workbench"] header strong { font-size: 20px; letter-spacing: -.4px; }
.cx header strong svg { width: 28px; height: 28px; }
.cx header nav { margin-left: auto; gap: 2px; font-size: 14px; }
.cx header small { white-space: nowrap; }
.cx small { display: block; color: var(--cx-muted); font: 400 13px/1.55 var(--cx-sans); }
.cx-frame { display: grid; grid-template-columns: clamp(188px,15vw,260px) minmax(0,1fr); min-height: calc(100dvh - 61px); }
.cx aside { padding: 20px 12px; background: var(--cx-surface); border-right: 1px solid var(--cx-edge); font-size: 14px; }
.cx aside small, .cx-hero small { font: 12px var(--cx-mono); text-transform: uppercase; letter-spacing: 1.4px; }
.cx aside small { margin: 32px 12px 12px; }
.cx aside [aria-current] { background: var(--cx-bg); font-weight: 600; box-shadow: inset 3px 0 var(--cx-accent), var(--cx-shadow-sm); }
.cx aside nav a > span:first-of-type { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cx-nav-count, .cx-status-pill { margin-left: auto; flex: none; padding: 1px 7px; border-radius: 999px; font: 500 11px/1.45 var(--cx-mono); border: 1px solid var(--cx-edge); background: var(--cx-bg); color: var(--cx-muted); white-space: nowrap; }
.cx-nav-count[data-tone="ok"], .cx-status-pill[data-tone="ok"] { color: var(--cx-ok); border-color: var(--cx-ok); }
.cx-nav-count[data-tone="warn"], .cx-status-pill[data-tone="warn"] { color: var(--cx-warn); border-color: var(--cx-warn); }
.cx-nav-count[data-tone="bad"], .cx-status-pill[data-tone="bad"] { color: var(--cx-bad); border-color: var(--cx-bad); }
.cx-nav-count[data-tone="accent"], .cx-status-pill[data-tone="accent"] { color: var(--cx-accent); border-color: var(--cx-accent); }
.cx main { width: 100%; max-width: 1680px; margin: 0 auto; padding: 0 var(--cx-pad) 40px; min-width: 0; }
.cx h1, .cx h2 { font: 400 28px/1.15 var(--cx-display); letter-spacing: -.6px; }
.cx[data-skin="workbench"] h1, .cx[data-skin="workbench"] h2 { font-weight: 600; letter-spacing: -.3px; }
.cx h1 { font-size: clamp(32px,3.6vw,48px); margin: 8px 0; letter-spacing: -1.1px; }
.cx[data-skin="workbench"] h1 { font-size: clamp(26px,2.8vw,36px); letter-spacing: -.5px; }
.cx p { margin: 0; color: var(--cx-muted); }
.cx-hero { padding: 36px 0 28px; position: relative; isolation: isolate; }
.cx[data-skin="workbench"] .cx-hero { padding: 22px 0 18px; }
.cx-hero a { display: inline-flex; padding: 0; min-height: 26px; }
.cx .cx-ridge { position: absolute; inset: auto 0 0 auto; width: 50%; height: 100%; z-index: -1; }
.cx-split, .cx-directory { display: grid; grid-template-columns: minmax(0,1.5fr) minmax(0,1fr); gap: var(--cx-gap); }
.cx section { margin: 20px 0 32px; min-width: 0; }
.cx[data-skin="workbench"] section { margin: 14px 0 22px; }
.cx section h2 { padding-bottom: 14px; border-bottom: 1px solid var(--cx-edge); }
.cx-rows > :is(div,a) { display: flex; align-items: center; gap: 14px; padding: var(--cx-row-py) 5px; border-bottom: 1px solid var(--cx-edge); border-radius: 0; font-weight: 550; min-width: 0; }
.cx-rows svg { width: 38px; height: 38px; padding: 9px; background: var(--cx-surface); border-radius: var(--cx-radius-sm); }
.cx-rows small { margin-top: 4px; }
.cx-directory { grid-template-columns: minmax(0,1fr) minmax(0,1.6fr); padding-top: 16px; border-top: 1px solid var(--cx-edge); }
.cx-directory > .cx-rows a { border: 0; border-radius: var(--cx-radius-sm); padding: 14px; }
.cx-directory article { padding: 12px 0; min-width: 0; }
.cx-directory article > a:first-child { display: none; }
.cx-directory p { margin: 12px 0 20px; }
.cx-directory article > a:not(:first-child) { width: fit-content; background: var(--cx-accent); color: var(--cx-accent-ink); padding: 10px 18px; }
.cx-directory h3 { margin-top: 30px; }
.cx-board { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(240px,100%),1fr)); gap: min(var(--cx-gap),20px); }
.cx-board section { background: var(--cx-surface); border-radius: var(--cx-radius); padding: 16px; margin: 0; }
.cx-board h2 { font-size: 22px; border: 0; }
.cx-board .cx-rows a { background: var(--cx-raised); border-radius: var(--cx-radius-sm); margin: 10px 0; padding: 14px; }
.cx-board .cx-rows a:hover { background: var(--cx-accent-wash); }
.cx-list { max-width: 92ch; }
.cx-rex { margin: 18px 0; padding: 14px 16px; background: var(--cx-surface); border: 1px solid var(--cx-edge); border-radius: var(--cx-radius); }
.cx-rex form { flex-wrap: wrap; align-items: baseline; gap: 12px; }
.cx .cx-rex label { border: 0; padding: 0; color: var(--cx-muted); font: 14px var(--cx-sans); }
.cx-rex select, .cx-rex summary, .cx .cx-rex button { min-height: 44px; padding: 10px 14px; border: 1px solid var(--cx-edge); border-radius: var(--cx-radius-sm); color: inherit; background: var(--cx-raised); font: 500 16px/1.4 var(--cx-sans); cursor: pointer; }
.cx-rex select { margin-left: 5px; }
.cx .cx-rex summary, .cx .cx-rex button { background: var(--cx-accent); color: var(--cx-accent-ink); border-color: var(--cx-accent); }
.cx-rex details { max-width: 52ch; min-width: 0; }
.cx-rex summary { list-style: none; cursor: pointer; }
.cx-rex summary::-webkit-details-marker { display: none; }
.cx-rex details[open] summary { background: transparent; color: var(--cx-accent); border-color: var(--cx-edge); }
.cx .cx-rex p { display: block; font: 15px/1.5 var(--cx-sans); color: inherit; margin: 0 0 12px; }
.cx-rex .confirm-body { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--cx-edge); }
.cx-term .cx-rex { background: var(--cx-accent-wash); }
.cx-timeline { max-width: 92ch; }
.cx-timeline section h2 { font: 500 14px var(--cx-mono); color: var(--cx-muted); border: 0; padding: 0 0 8px; }
.cx-timeline .cx-rows { position: relative; }
.cx-timeline .cx-rows::before { content: ""; position: absolute; left: 18px; inset-block: 28px; width: 2px; background: var(--cx-edge); }
.cx-timeline .cx-rows a { position: relative; padding: 12px 8px 12px 0; border: 0; border-radius: var(--cx-radius-sm); }
.cx-timeline .cx-rows svg { border-radius: 50%; border: 1px solid var(--cx-edge); background: var(--cx-bg); }
.cx-timeline small { font-family: var(--cx-mono); }
.cx [hidden] { display: none; }
.cx :focus-visible { outline: 2px solid var(--cx-accent); outline-offset: -2px; }
.cx header button, .cx dialog button, .cx kbd {
  border: 1px solid var(--cx-edge); background: var(--cx-bg); color: inherit; border-radius: 7px;
  font: 13px var(--cx-sans); min-height: 38px; padding: 6px 10px;
}
.cx header button, .cx-tools { display: flex; gap: 10px; align-items: center; }
.cx header button:hover, .cx dialog button:hover, .cx a[aria-selected="true"] { background: var(--cx-accent-wash); color: var(--cx-accent); }
.cx kbd { font: 12px var(--cx-mono); padding: 3px 6px; border-radius: 5px; min-height: auto; white-space: nowrap; }
#cx-find { margin-left: auto; }
#cx-shortcuts { justify-content: center; width: 38px; font-weight: 600; }
.cx header nav { margin-left: 0; }
.cx dialog, #cx-prefix { background: var(--cx-raised); color: inherit; border: 1px solid var(--cx-edge); border-radius: 16px; box-shadow: var(--cx-shadow); }
.cx dialog { padding: 0; width: min(92vw, 560px); max-height: 85dvh; }
.cx dialog::backdrop { background: #15282666; }
.cx dialog > div { padding: 18px; }
.cx-tools { justify-content: space-between; }
.cx-tools input { min-width: 0; flex: 1; font: 16px var(--cx-sans); color: inherit; background: none; border: 0; padding: 10px 6px; }
.cx dialog p { color: inherit; margin: 14px 0; }
.cx dialog label { display: block; padding-top: 16px; border-top: 1px solid var(--cx-edge); }
#cx-results { max-height: 52dvh; overflow: auto; margin-top: 12px; }
#cx-results a { justify-content: space-between; }
#cx-results a[aria-selected="true"] { box-shadow: inset 3px 0 var(--cx-accent); }
.cx-jump-remote { border-top: 1px solid var(--cx-edge); margin-top: 6px; padding-top: 6px; }
.cx-jumps { display: flex; flex-wrap: wrap; gap: 12px 18px; font-size: 14px; }
#cx-prefix { position: fixed; z-index: 1; bottom: 20px; left: 50%; transform: translateX(-50%); width: max-content; max-width: 94vw; padding: 16px; }
.cx .cx-step { display: flex; align-items: center; gap: 10px; margin: 16px 0; border-bottom: 1px solid var(--cx-edge); padding-bottom: 12px; }
.cx-step [data-return] { margin-right: auto; font-weight: 550; color: var(--cx-accent); }
.cx-step small { white-space: nowrap; }
.cx-step [aria-disabled] { color: var(--cx-muted); padding: 10px 12px; }
.cx-inspect { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr); gap: var(--cx-gap); align-items: start; }
.cx-inspect .cx-rows a[aria-current] { background: var(--cx-accent-wash); color: var(--cx-accent); box-shadow: inset 3px 0 var(--cx-accent); padding-left: 14px; }
.cx-inspect .cx-board { grid-template-columns: 1fr; }
.cx-inspect .cx-board section { padding: 12px; }
.cx-inspect .cx-board a { padding: 12px; }
.cx-inspect article { padding: clamp(16px, 3vw, 44px); border: 1px solid var(--cx-edge); border-radius: var(--cx-radius); background: var(--cx-raised); box-shadow: var(--cx-shadow-card); min-width: 0; }
.cx-inspect article h1 { font-size: clamp(28px, 3vw, 40px); margin: 16px 0 8px; }
.cx-inspect article p + p { border-top: 1px solid var(--cx-edge); margin: 24px 0 10px; padding-top: 24px; color: inherit; font-size: 17px; }
.cx-inspect article a { margin-top: 24px; padding-left: 0; color: var(--cx-accent); }
.cx-rows a:target { scroll-margin: 20vh; background: var(--cx-accent-wash); }
.cx-live-banner:empty { display: none; }
.cx-live-banner { padding: 8px 24px; background: var(--cx-accent-wash); border-bottom: 1px solid var(--cx-edge); color: var(--cx-ink); font: 500 13px/1.4 var(--cx-sans); }
.cx-live-banner a { display: inline; padding: 0; min-height: 0; color: var(--cx-accent); text-decoration: underline; }
.cx-skin-toggle { font: 500 13px var(--cx-sans); min-height: 38px; padding: 6px 10px; border: 1px solid var(--cx-edge); border-radius: 7px; white-space: nowrap; }
.cx-repo-menu { margin: 14px 0 4px; position: relative; }
.cx-repo-menu summary { display: flex; align-items: center; gap: 8px; padding: 8px 10px; min-height: 40px; border: 1px solid var(--cx-edge); border-radius: var(--cx-radius-sm); background: var(--cx-bg); color: var(--cx-ink); font: 500 13px var(--cx-mono); cursor: pointer; list-style: none; }
.cx-repo-menu summary::-webkit-details-marker { display: none; }
.cx-repo-menu summary:hover, .cx-repo-menu[open] summary { border-color: var(--cx-accent); background: var(--cx-accent-wash); }
.cx-repo-menu summary svg { width: 16px; height: 16px; flex: none; }
.cx-repo-menu summary span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cx-repo-menu summary small { margin-left: auto; font: 400 12px var(--cx-sans); color: var(--cx-muted); white-space: nowrap; }
.cx .cx-repo-list { display: flex; flex-direction: column; align-items: stretch; gap: 4px; margin-top: 6px; padding: 6px; border: 1px solid var(--cx-edge); border-radius: var(--cx-radius-sm); background: var(--cx-raised); box-shadow: var(--cx-shadow); }
.cx-repo-list button { width: 100%; text-align: left; padding: 8px 10px; min-height: 36px; border: 0; border-radius: var(--cx-radius-sm); background: transparent; color: var(--cx-ink); font: 500 13px var(--cx-mono); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cx-repo-list button:hover { background: var(--cx-accent-wash); color: var(--cx-accent); }
.cx-repo-list button[aria-current="true"] { background: var(--cx-accent-wash); color: var(--cx-accent); font-weight: 600; }
.cx-jump-repos { margin: 12px 0 6px; }
@media(max-width: 1080px) { .cx header small, #cx-find kbd { display: none; } }
@media(max-width: 900px) { #cx-find span { display: none; } }
@media(max-width: 780px) { .cx .cx-skin-toggle { display: none; } }
`;
