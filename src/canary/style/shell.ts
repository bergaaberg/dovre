export const SHELL_CSS = String.raw`
.cx a { display: flex; align-items: center; gap: 10px; padding: 10px 12px; text-decoration: none; border-radius: var(--cx-radius-sm); min-height: 44px; }
.cx a:hover, .cx a[aria-current] { background: var(--cx-accent-wash); color: var(--cx-accent); }
.cx svg { width: 19px; height: 19px; flex: none; color: var(--cx-accent); }
.cx header, .cx header strong, .cx header nav, .cx form { display: flex; align-items: center; gap: 10px; }
.cx header { background: var(--cx-surface); padding: 8px 24px; flex-wrap: wrap; row-gap: 6px; }
.cx header :is(strong, button, a, select) { white-space: nowrap; flex-shrink: 0; }
.cx header strong { font: 600 24px var(--cx-display); letter-spacing: -.8px; }
.cx[data-skin="workbench"] header strong { font-size: 20px; letter-spacing: -.4px; }
.cx header strong svg { width: 28px; height: 28px; }
.cx header nav { margin-left: auto; gap: 2px; font-size: 14px; }
.cx header small { white-space: nowrap; }
.cx small { display: block; color: var(--cx-muted); font: 400 13px/1.55 var(--cx-sans); }
.cx-frame { display: grid; grid-template-columns: clamp(188px,15vw,260px) minmax(0,1fr); min-height: calc(100dvh - 61px); }
.cx aside { padding: 20px 12px; background: var(--cx-surface); font-size: 14px; }
.cx aside svg { color: var(--cx-muted); }
.cx aside nav a { min-height: 38px; padding: 7px 12px; }
.cx aside small, .cx-hero small { font: 500 13px/1.4 var(--cx-sans); }
.cx aside small { margin: 28px 12px 8px; }
.cx aside [aria-current] { background: var(--cx-accent-wash); font-weight: 600; }
.cx aside [aria-current] svg { color: inherit; }
.cx aside nav a > span:first-of-type { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cx main { width: 100%; max-width: 1680px; margin: 0 auto; padding: 0 var(--cx-pad) 40px; min-width: 0; }
.cx h1, .cx h2 { font: 400 23px/1.2 var(--cx-display); letter-spacing: -.4px; }
.cx[data-skin="workbench"] h1, .cx[data-skin="workbench"] h2 { font-size: 20px; font-weight: 600; letter-spacing: -.2px; }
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
.cx section h2 { padding-bottom: 6px; }
.cx-rows > :is(div,a) { display: flex; align-items: center; gap: 14px; margin: 2px 0; padding: 10px 12px; border-radius: 12px; font-weight: 550; min-width: 0; }
.cx-rows > a:hover { background: var(--cx-fill); color: inherit; }
.cx-rows svg { width: 38px; height: 38px; padding: 10px; background: var(--cx-tint); border-radius: 50%; }
.cx-rows small { margin-top: 1px; }
.cx-directory { grid-template-columns: minmax(0,1fr) minmax(0,1.6fr); }
.cx-directory > .cx-rows a[aria-current] { background: var(--cx-accent-wash); color: var(--cx-accent); }
.cx-directory article { padding: 12px 0; min-width: 0; }
.cx-directory article > a:first-child { display: none; }
.cx-directory p { margin: 12px 0 20px; }
.cx-directory article > a:not(:first-child) { width: fit-content; min-height: 38px; background: var(--cx-accent); color: var(--cx-accent-ink); padding: 8px 18px; border-radius: 999px; font: 550 14px var(--cx-sans); }
.cx-directory h3 { margin-top: 30px; }
.cx-board { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(240px,100%),1fr)); gap: 12px; }
.cx .cx-board section { background: var(--cx-fill); border-radius: var(--cx-radius); padding: 14px; margin: 0; }
.cx .cx-board h2 { padding: 0 4px 4px; font-size: 18px; }
.cx-board .cx-rows a { background: var(--cx-fill); margin: 8px 0 0; padding: 12px 14px; }
.cx-board .cx-rows a:hover { background: var(--cx-tint); }
.cx-list { max-width: 92ch; }
.cx-timeline { max-width: 92ch; }
.cx .cx-timeline section h2 { font: 500 14px var(--cx-sans); color: var(--cx-muted); letter-spacing: 0; padding: 0 0 8px; }
.cx-timeline .cx-rows { position: relative; }
.cx-timeline .cx-rows::before { content: ""; position: absolute; left: 30px; inset-block: 28px; width: 2px; background: var(--cx-tint); }
.cx-timeline .cx-rows a { position: relative; }
.cx-timeline .cx-rows svg { background: linear-gradient(var(--cx-tint),var(--cx-tint)), var(--cx-bg); }
.cx-timeline small { font-family: var(--cx-mono); }
.cx [hidden] { display: none; }
.cx :focus-visible { outline: 2px solid var(--cx-accent); outline-offset: -2px; }
.cx header button, .cx dialog .cx-tools button {
  border: 0; background: var(--cx-tint); color: inherit; border-radius: 999px;
  font: 500 13px var(--cx-sans); min-height: 38px; padding: 6px 14px;
}
.cx header button, .cx-tools { display: flex; gap: 10px; align-items: center; }
.cx header button:hover, .cx .cx-skin-toggle:hover, .cx dialog .cx-tools button:hover { background: var(--cx-tint-strong); color: inherit; }
.cx a[aria-selected="true"] { background: var(--cx-accent-wash); color: var(--cx-accent); }
.cx kbd { background: var(--cx-tint); color: inherit; font: 500 12px var(--cx-sans); padding: 3px 7px; border-radius: 6px; white-space: nowrap; }
#cx-find { margin-left: auto; }
#cx-shortcuts { justify-content: center; width: 38px; font-weight: 600; }
.cx header nav a { min-height: 38px; padding: 6px 14px; border-radius: 999px; }
.cx header nav { margin-left: 0; }
.cx dialog, #cx-prefix { background: var(--cx-raised); color: inherit; border: 0; border-radius: 22px; box-shadow: 0 0 0 1px var(--cx-line), var(--cx-shadow); }
.cx dialog { padding: 0; width: min(92vw, 560px); max-height: 85dvh; }
.cx dialog::backdrop { background: #0a0f1466; }
.cx dialog > div { padding: 18px; }
.cx-tools { justify-content: space-between; }
.cx-tools input { min-width: 0; flex: 1; font: 16px var(--cx-sans); color: inherit; background: none; border: 0; padding: 10px 6px; }
.cx dialog p { color: inherit; margin: 14px 0; }
.cx dialog label { display: flex; align-items: center; gap: 8px; padding-top: 16px; }
.cx .cx-tools input:focus-visible { outline: none; }
#cx-results { max-height: 52dvh; overflow: auto; margin-top: 12px; }
#cx-results a { justify-content: space-between; }
#cx-results a { border-radius: 12px; }
.cx-jump-remote { margin-top: 6px; padding-top: 6px; }
.cx-jumps { display: flex; flex-wrap: wrap; gap: 12px 18px; font-size: 14px; }
#cx-prefix { position: fixed; z-index: 1; bottom: 20px; left: 50%; transform: translateX(-50%); width: max-content; max-width: 94vw; padding: 16px; }
.cx .cx-step { display: flex; align-items: center; gap: 6px; margin: 14px 0 6px; }
.cx .cx-step a { min-height: 38px; border-radius: 999px; }
.cx-step [data-return] { margin-right: auto; font-weight: 550; color: var(--cx-accent); }
.cx-step small { white-space: nowrap; }
.cx-step [aria-disabled] { color: var(--cx-muted); padding: 10px 12px; }
.cx-inspect { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr); gap: var(--cx-gap); align-items: start; }
.cx-inspect .cx-rows a[aria-current] { background: var(--cx-accent-wash); color: var(--cx-accent); }
.cx-inspect .cx-list svg { display: none; }
.cx-inspect .cx-board { grid-template-columns: 1fr; }
.cx-inspect article { padding: clamp(16px, 3vw, 44px); border-radius: 22px; background: var(--cx-raised); min-width: 0; }
.cx-inspect article h1 { font-size: clamp(28px, 3vw, 40px); margin: 16px 0 8px; }
.cx-inspect article p + p { margin: 18px 0 10px; color: inherit; font-size: 17px; }
.cx-inspect article a { margin-top: 24px; padding-left: 0; color: var(--cx-accent); }
.cx-rows a:target { scroll-margin: 20vh; background: var(--cx-accent-wash); }
.cx-live-banner:empty { display: none; }
.cx-live-banner { padding: 8px 24px; background: var(--cx-accent-wash); color: var(--cx-ink); font: 500 13px/1.4 var(--cx-sans); }
.cx-live-banner a { display: inline; padding: 0; min-height: 0; color: var(--cx-accent); text-decoration: underline; }
.cx .cx-skin-toggle { font: 500 13px var(--cx-sans); min-height: 38px; padding: 6px 14px; border-radius: 999px; background: var(--cx-tint); white-space: nowrap; min-width: 104px; justify-content: center; }
.cx-repo-menu { margin: 14px 0 4px; position: relative; }
.cx-repo-menu summary { display: flex; align-items: center; gap: 8px; padding: 8px 12px; min-height: 40px; border-radius: 12px; background: var(--cx-fill); color: var(--cx-ink); font: 500 13px var(--cx-sans); cursor: pointer; list-style: none; }
.cx-repo-menu summary::-webkit-details-marker { display: none; }
.cx-repo-menu summary:hover, .cx-repo-menu[open] summary { background: var(--cx-tint); }
.cx-repo-menu summary svg { width: 16px; height: 16px; flex: none; }
.cx-repo-menu summary span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cx-repo-menu summary small { margin-left: auto; font: 400 12px var(--cx-sans); color: var(--cx-muted); white-space: nowrap; }
.cx .cx-repo-list { display: flex; flex-direction: column; align-items: stretch; gap: 2px; margin-top: 6px; padding: 6px; border-radius: var(--cx-radius); background: var(--cx-raised); box-shadow: 0 0 0 1px var(--cx-line), var(--cx-shadow); }
.cx-repo-list button { width: 100%; text-align: left; padding: 8px 10px; min-height: 36px; border: 0; border-radius: var(--cx-radius-sm); background: transparent; color: var(--cx-ink); font: 500 13px var(--cx-sans); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cx-repo-list button:hover { background: var(--cx-accent-wash); color: var(--cx-accent); }
.cx-repo-list button[aria-current="true"] { background: var(--cx-accent-wash); color: var(--cx-accent); font-weight: 600; }
.cx-jump-repos { margin: 12px 0 6px; }
@media(max-width: 1080px) { .cx header small, #cx-find kbd { display: none; } }
@media(max-width: 900px) { #cx-find span { display: none; } }
@media(max-width: 780px) { .cx .cx-skin-toggle { display: none; } }
`;
