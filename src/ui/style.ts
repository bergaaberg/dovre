/**
 * The one stylesheet: the morning view (design direction C, 2026-10-22). Snow, granite and fjord
 * by day; night in the mountains by dark. Served as /assets/app.<hash>.css.
 * Order: tokens → base → shell → briefing and horizon → cards and rows → the kit's classes
 * (pages built from src/ui/kit.ts) → page parts. Colour means status: ok, warn, bad. The accent
 * (fjord) is for links, your own things, the sun and agents.
 */
import { FIELDS_CSS } from "./fields.ts";
import { SPLASH_CSS } from "./splash.ts";
import { CLIMB_CSS } from "./climb.ts";
import { MORNING_CSS, SWATCH_CSS, THEME_CSS } from "./themes.ts";

/** Reading settings (#183): code keeps --mono whatever the font. */
const READING_CSS = String.raw`
:root[data-font="mono"] { --sans: var(--nordwand); --serif: var(--sans); --serif-text: var(--sans); --display: var(--sans); }
:root[data-font="serif"] { --sans: Charter, "Bitstream Charter", "Iowan Old Style", Georgia, Cambria, serif; --serif: var(--sans); --serif-text: var(--sans); --display: var(--sans); }
:root[data-size="small"] { --zoom: 0.92; }
:root[data-size="large"] { --zoom: 1.12; }
:root[data-size="larger"] { --zoom: 1.25; }
:root[data-lh="tight"] { --lh: 1.35; }
:root[data-lh="loose"] { --lh: 1.7; }
`;

/** Numbers and charts (src/ui/kit.ts Stat…Gauge, src/ui/charts.view.ts). */
const CHARTS_CSS = String.raw`
.viz svg.wide { display: block; } .viz.wide-only { display: block; }
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: 12px; margin: 0 0 16px; }
.stat { display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--line); border-radius: var(--r); padding: 12px 16px; text-decoration: none; box-shadow: var(--shadow); min-width: 0; transition: border-color 0.15s ease, transform 0.15s ease; }
a.stat:hover { border-color: var(--accent-line); background: color-mix(in srgb, var(--accent-soft) 22%, var(--surface)); }
.stat .label { color: var(--ink-2); font-size: var(--fs-s); font-weight: 500; }
.stat .value { font-size: 1.6rem; font-weight: 650; letter-spacing: -0.025em; line-height: 1.25; margin-top: 2px; }
.stat .foot { color: var(--ink-2); font-size: var(--fs-s); display: flex; gap: 8px; align-items: center; justify-content: space-between; margin-top: 2px; }
.stat .stat-viz { margin-top: 7px; }
.stat.bad { border-color: color-mix(in srgb, var(--bad) 45%, var(--line)); background: color-mix(in srgb, var(--bad-soft) 28%, var(--surface)); } .stat.bad .value { color: var(--bad); }
.stat.warn { border-color: color-mix(in srgb, var(--warn) 45%, var(--line)); background: color-mix(in srgb, var(--warn-soft) 28%, var(--surface)); } .stat.warn .value { color: var(--warn); }
.stat.ok { border-color: color-mix(in srgb, var(--ok) 35%, var(--line)); } .stat.ok .value { color: var(--ok); }
.stat.accent { border-color: var(--accent-line); } .stat.accent .value { color: var(--accent); }
.delta { font-size: var(--fs-s); font-weight: 600; letter-spacing: 0; color: var(--ink-2); white-space: nowrap; vertical-align: 0.2em; }
.delta.ok { color: var(--ok); } .delta.bad { color: var(--bad); }
.stat .value { font-variant-numeric: proportional-nums; }
svg.sparkline { display: block; width: 100%; height: 28px; overflow: visible; }
svg.sparkline .spark-line { fill: none; stroke: var(--ink-2); stroke-width: 1.5; stroke-linejoin: round; stroke-linecap: round; }
svg.sparkline .spark-area { fill: var(--ink-2); opacity: 0.08; }
svg.sparkline.accent .spark-line { stroke: var(--accent); } svg.sparkline.accent .spark-area { fill: var(--accent); }
svg.sparkline.ok .spark-line { stroke: var(--ok); } svg.sparkline.ok .spark-area { fill: var(--ok); }
svg.sparkline.warn .spark-line { stroke: var(--warn); } svg.sparkline.warn .spark-area { fill: var(--warn); }
svg.sparkline.bad .spark-line { stroke: var(--bad); } svg.sparkline.bad .spark-area { fill: var(--bad); }
svg.pulse { display: block; width: 100%; height: 28px; }
svg.pulse .pulse-hit { fill: transparent; }
svg.pulse .pulse-bar { fill: color-mix(in srgb, var(--ink-3) 55%, transparent); }
svg.pulse .pulse-col.none .pulse-bar { fill: var(--line); }
svg.pulse .pulse-col.warn .pulse-bar { fill: var(--warn); }
svg.pulse .pulse-col.bad .pulse-bar { fill: var(--bad); }
svg.pulse .pulse-col:hover .pulse-bar { fill: var(--ink); }
svg.pulse .pulse-mark rect { fill: var(--accent); }
.gauge { position: relative; display: block; height: 6px; width: 100%; background: var(--surface-2); border-radius: 999px; overflow: hidden; }
.gauge-fill { display: block; height: 100%; background: var(--s1); border-radius: 999px; }
.gauge.accent .gauge-fill { background: var(--accent); }
.gauge.ok .gauge-fill { background: var(--ok); }
.gauge.warn .gauge-fill { background: var(--warn); }
.gauge.bad .gauge-fill { background: var(--bad); }
.gauge-mark { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--ink); opacity: 0.65; }
/* A bare item has no lead: the text takes the room, the end keeps its words whole (at most half the row). On the phone the end goes under the text. */
.item.bare { grid-template-columns: minmax(0, 1fr) fit-content(50%); }
.item.bare > .end { text-align: right; color: var(--ink-2); font-size: var(--fs-s); justify-self: end; overflow-wrap: break-word; padding-top: 2px; }
.item.bare > .below { grid-column: 1 / -1; min-width: 0; margin-top: 6px; }
.item.bare .main > .dot { margin-right: 8px; }
@media (max-width: 40rem) {
  .item.bare { grid-template-columns: minmax(0, 1fr); }
  .item.bare > .end { justify-self: start; text-align: left; padding-top: 4px; }
}
.item.bare > .main > form, .item.bare > .end > form { margin: 0; }
.panel-head svg.sparkline, .panel-head .meta svg.sparkline { display: inline-block; width: 120px; height: 24px; vertical-align: middle; }
.item .line svg.pulse { height: 18px; margin-top: 0.35rem; }
/* Issues (src/packs/core/issues/): labels are neutral pills; the trail holds linked PRs, sub-issue progress and stale. */
.issue-ref { font: 600 var(--fs-xs)/1.4 var(--mono); color: var(--ink-2); white-space: nowrap; }
.issue-labels { display: inline-flex; flex-wrap: wrap; gap: .25rem; vertical-align: middle; margin-right: .35rem; }
.issue-trail { display: inline-flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: .35rem; }
.issue-subs { display: inline-flex; align-items: center; gap: .3rem; font-size: var(--fs-xs); color: var(--ink-2); }
.issue-subs .gauge { width: 3rem; }
.issue-acts { margin-top: .4rem; }
.issue-acts > summary { cursor: pointer; font-size: var(--fs-xs); color: var(--ink-2); }
.issue-acts-body { display: flex; flex-wrap: wrap; align-items: flex-start; gap: .5rem; padding-top: .5rem; }
.issue-comment { display: flex; flex-wrap: wrap; gap: .4rem; flex: 1 1 18rem; margin: 0; }
.issue-comment textarea { flex: 1 1 14rem; min-height: 2.4rem; }
.issue-comment-text { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0 0 1rem; padding: .75rem 1rem; border-left: 3px solid var(--line); background: var(--surface-2); }
.viz svg.narrow { display: none; }
/* On a phone the narrow drawing replaces the wide one (its text stays readable instead of shrinking). */
@media (max-width: 40rem) { .viz svg.wide { display: none; } .viz svg.narrow { display: block; } }
.viz > * { min-width: 0; }
.viz svg text { fill: var(--ink-2); font: 11px var(--mono); font-variant-numeric: tabular-nums; }
.viz .grid { stroke: var(--line); stroke-width: 1; }
.viz .line { fill: none; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
.viz circle.dot { stroke: var(--surface); stroke-width: 2; box-shadow: none; }
.viz svg text.end { fill: var(--ink); font-size: 12px; font-weight: 500; }
/* A chart's day table: headers as written (they're often paths), and how many empty days it left out. */
table.data.days th { text-transform: none; letter-spacing: 0; } table.data.days td:first-child { white-space: nowrap; }
.viz .table-note { margin: .4rem 0 0; font-size: var(--fs-xs); color: var(--ink-2); }
.viz .base { stroke: var(--axis); stroke-width: 1; }
.viz .limit { stroke: var(--warn); stroke-width: 1.25; stroke-dasharray: 4 3; }
.viz svg text.limit-label { fill: var(--warn); font-weight: 600; }
.viz .cross { stroke: var(--ink-2); stroke-width: 1; stroke-dasharray: 3 3; visibility: hidden; }
.viz .col:hover .cross, .viz .col.picked .cross { visibility: visible; }
.viz rect.cell.picked { stroke: var(--ink); stroke-width: 1.5; }
.viz .hit { fill: transparent; }
.viz .bar:hover, .viz .cell:hover { opacity: 0.78; }
.viz .zero { fill: var(--surface-2); }
.viz .sankey-link { fill-opacity: 0.28; transition: fill-opacity 0.15s ease; }
.viz .sankey-link:hover { fill-opacity: 0.62; }
.viz .sankey-node { rx: 3px; }
ol.funnel { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.55rem; }
ol.funnel > li { display: grid; grid-template-columns: minmax(7rem, 14rem) minmax(0, 1fr) minmax(6.5rem, auto); gap: 0.75rem; align-items: center; }
ol.funnel .f-label { font-weight: 500; text-align: right; overflow-wrap: anywhere; }
ol.funnel .f-track { position: relative; display: block; height: 20px; background: var(--surface-2); border-radius: var(--r-s); overflow: hidden; }
ol.funnel .f-ghost, ol.funnel .f-bar { position: absolute; left: 0; top: 0; bottom: 0; border-radius: var(--r-s); }
ol.funnel .f-ghost { background: color-mix(in srgb, var(--s1) 16%, transparent); }
ol.funnel .f-bar { background: var(--s1); }
ol.funnel .f-bar.s2 { background: var(--s2); } ol.funnel .f-bar.s3 { background: var(--s3); }
ol.funnel .f-num { white-space: nowrap; font-variant-numeric: tabular-nums; }
/* On the phone the label and number share a line and the bar runs full width under them: beside a long label it had no room left. */
@media (max-width: 40rem) {
  ol.funnel { gap: 0.8rem; }
  ol.funnel > li { grid-template-columns: minmax(0, 1fr) auto; gap: 0.3rem 0.75rem; }
  ol.funnel .f-label { text-align: left; }
  ol.funnel .f-track { grid-column: 1 / -1; grid-row: 2; height: 14px; }
}
.legend .key { display: inline-block; width: 14px; height: 3px; border-radius: 2px; vertical-align: middle; margin-right: 0.35rem; }
.legend .swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; vertical-align: middle; margin-right: 1px; }
ul.hbars { list-style: none; padding: 0; margin: 0.5rem 0 1rem; }
ul.hbars li { display: grid; grid-template-columns: minmax(8rem, 15rem) 1fr auto; gap: 0.75rem; align-items: center; padding: 0.25rem 0; }
ul.hbars .track { display: block; height: 0.65rem; background: var(--surface-2); border-radius: 4px; overflow: hidden; }
ul.hbars .fill { display: block; height: 100%; background: linear-gradient(90deg, var(--s1), color-mix(in srgb, var(--s1) 80%, var(--accent))); border-radius: 4px; min-width: 2px; }
ul.hbars .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
/* On the phone a row stacks (label, bar, number): a note beside a fixed-width label pushed the page wider than the screen. */
@media (max-width: 40rem) {
  ul.hbars li { grid-template-columns: minmax(0, 1fr); gap: 0.25rem; padding: 0.35rem 0; }
  ul.hbars .num { text-align: left; white-space: normal; overflow-wrap: anywhere; }
}
.stack-wrap { padding: 10px 16px; border-bottom: 1px solid var(--line); background: color-mix(in srgb, var(--surface-2) 35%, var(--surface)); }
.panel-body:not(.flush) > .stack-wrap { padding: 0 0 0.65rem; margin-bottom: 0.65rem; background: transparent; }
.stack-bar { display: flex; height: 10px; border-radius: 999px; overflow: hidden; background: var(--surface-2); gap: 2px; margin-bottom: 0.4rem; }
.stack-seg { display: block; height: 100%; min-width: 3px; flex: 0 1 0; }
.div-bar { display: grid; grid-template-columns: minmax(0, 1fr) 2px minmax(0, 1fr); align-items: center; height: 8px; margin-top: 0.35rem; max-width: 26rem; }
.div-bar > .div-neg, .div-bar > .div-pos { display: flex; height: 100%; background: var(--surface-2); }
.div-bar > .div-neg { justify-content: flex-end; border-radius: 999px 0 0 999px; }
.div-bar > .div-pos { border-radius: 0 999px 999px 0; }
.div-neg > span { display: block; height: 100%; background: var(--s2); border-radius: 999px 0 0 999px; }
.div-pos > span { display: block; height: 100%; background: var(--s1); border-radius: 0 999px 999px 0; }
.div-mid { height: 14px; background: var(--axis); }
.legend.div-key { margin: 0; font-size: var(--fs-s); }
.swatch.div-l { background: var(--s2); } .swatch.div-r { background: var(--s1); }
`;

export const STYLE = String.raw`
/* ── Type: Nordwand Mono for code, and for everything when picked (assets/fonts, SIL OFL 1.1; tywr/Nordwand-Mono 1.3.3) ── */
@font-face { font-family: "Nordwand Mono"; src: url("/assets/fonts/NordwandMono-Light.woff2") format("woff2"); font-weight: 300; font-style: normal; font-display: swap; }
@font-face { font-family: "Nordwand Mono"; src: url("/assets/fonts/NordwandMono-Regular.woff2") format("woff2"); font-weight: 400; font-style: normal; font-display: swap; }
@font-face { font-family: "Nordwand Mono"; src: url("/assets/fonts/NordwandMono-Italic.woff2") format("woff2"); font-weight: 400; font-style: italic; font-display: swap; }
@font-face { font-family: "Nordwand Mono"; src: url("/assets/fonts/NordwandMono-Medium.woff2") format("woff2"); font-weight: 500; font-style: normal; font-display: swap; }
@font-face { font-family: "Nordwand Mono"; src: url("/assets/fonts/NordwandMono-SemiBold.woff2") format("woff2"); font-weight: 600; font-style: normal; font-display: swap; }
@font-face { font-family: "Nordwand Mono"; src: url("/assets/fonts/NordwandMono-Bold.woff2") format("woff2"); font-weight: 700; font-style: normal; font-display: swap; }

/* ── Tokens ─────────────────────────────────────────────────────────────── */
:root {
  /* The bottom inset, held still: Chrome on Android animates safe-area-inset-bottom as its toolbar
     shows and hides, which moved the tab bar while scrolling. Elsewhere the max isn't known: the plain inset. */
  --sab: env(safe-area-max-inset-bottom, env(safe-area-inset-bottom, 0px));
  color-scheme: light dark;
  --nordwand: "Nordwand Mono", "Cascadia Mono", Consolas, monospace;
  --sans-system: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  /* A neutral sans by default; Nordwand Mono and a serif are Settings → Look's choices (#419). */
  --sans: var(--sans-system);
  --serif: var(--sans);
  --serif-text: var(--sans);
  --display: var(--sans);
  --mono: var(--nordwand);
  /* Reading settings (Settings → Layout, #183): the text size scales these, --lh is body text's line height. */
  --zoom: 1; --lh: 1.5;
  --fs-xs: calc(12px * var(--zoom)); --fs-s: calc(13px * var(--zoom)); --fs-m: calc(15px * var(--zoom)); --fs-l: calc(18px * var(--zoom)); --fs-xl: calc(23px * var(--zoom)); --fs-hero: calc(50px * var(--zoom));
  --r: 12px; --r-s: 8px;

  /* the palette: morning in the cabin (src/ui/themes.ts) */
  ${MORNING_CSS}

  /* Aliases kept for external packs; core rules use --ink*, --line*, --fs-s/m/l, --r, --r-s and --sans. */
  --text: var(--ink); --text-2: var(--ink-2); --text-3: var(--ink-3); --border: var(--line); --border-2: var(--line-2);
  --fs-sm: var(--fs-s); --fs: calc(14px * var(--zoom)); --fs-md: var(--fs-m); --fs-lg: var(--fs-l); --r-lg: var(--r); --r-sm: 6px; --font: var(--sans);
  /* the charts' (src/ui/charts.view.ts): series are identity, not status */
  --s1: var(--c1); --s2: var(--c2); --grid: var(--line); --axis: var(--line-2);
  /* each agent harness's hue (#239): identity, not status. Mixed with the theme's ink and surface
     where used (.harness), so one value reads in every theme. */
  --hn-claude: #c8693f; --hn-codex: #7277dc; --hn-omp: #9d62c8; --hn-copilot: #9d62c8; --hn-agy: #c4508f;
}
/* The accents, night under the system's dark unless I've picked a theme, and each theme (src/ui/themes.ts). */
${THEME_CSS}
${READING_CSS}

/* ── Base ───────────────────────────────────────────────────────────────── */
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: var(--bg); color: var(--ink); font: var(--fs-m)/var(--lh) var(--sans); font-variant-numeric: tabular-nums;
  background-image: linear-gradient(180deg, var(--sky) 0, var(--bg) 560px); background-repeat: no-repeat; }
a { color: inherit; text-decoration-color: var(--line-2); text-underline-offset: 3px; }
a:hover { color: var(--accent); text-decoration-color: currentColor; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 6px; }
h1, h2, h3, h4, h5 { margin: 0; text-wrap: balance; }
p { margin: 0.5rem 0; }
code, kbd, .mono { font-family: var(--mono); font-size: 0.88em; }
code { background: var(--surface-2); border: 1px solid var(--line); padding: .1em .36em; border-radius: 5px; overflow-wrap: anywhere; }
pre code { border: 0; padding: 0; background: none; }
hr { border: 0; border-top: 1px solid var(--line); margin: 1.25rem 0; }
:where(svg[aria-hidden="true"]) { width: 1.15em; height: 1.15em; flex: none; vertical-align: -0.2em; }
details > summary { cursor: pointer; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.t2 { color: var(--ink-2); } .t3 { color: var(--ink-3); } .sm { font-size: var(--fs-s); } .nowrap { white-space: nowrap; }
.ok { color: var(--ok); } .bad { color: var(--bad); } .warn { color: var(--warn); }

/* ── Shell: the rail, the top bar, the page (the workbench) ─────
   Wide: a rail of four places (Now, Flow, Apps, Code) with search, sync and You's pages at its foot; the place's
   pages are tabs in the top bar. Narrow (900px and under): the bar with the menu button, the full menu as a sheet. */
.shell { display: grid; grid-template-columns: 76px minmax(0, 1fr); min-height: 100vh; }
.col { min-width: 0; display: flex; flex-direction: column; }
.side { position: sticky; top: 0; height: 100vh; overflow-y: auto; scrollbar-width: none; display: flex; flex-direction: column; align-items: stretch; gap: 4px; padding: 14px 8px 12px; font-size: var(--fs-s); color: var(--ink-2); border-right: 1px solid var(--line); background: var(--sky); z-index: 35; }
.side-top { display: flex; align-items: center; justify-content: center; margin: 0 0 10px; }
.brand { display: flex; align-items: center; gap: 10px; text-decoration: none; color: var(--ink); }
.brand svg { width: 30px; height: 22px; color: var(--accent); flex: none; }
.brand span { font: 600 21px/1 var(--serif); letter-spacing: .01em; }
.side .brand > span { display: none; }
.side-menu { display: none; border: 0; background: none; padding: 6px; color: var(--ink-2); }
.side-menu svg { width: 20px; height: 20px; }
.side-nav { display: flex; flex-direction: column; }
.side-g { display: grid; gap: 1px; margin: 0 0 12px; }
.side-h { margin: 6px 0 3px 10px; font-size: 11px; letter-spacing: .1em; text-transform: uppercase; color: var(--ink-3); }
.side a, .side-sync { display: flex; align-items: center; gap: 11px; width: 100%; padding: 6px 10px; border: 0; border-radius: 8px; background: none; font: inherit; color: var(--ink-2); text-align: left; text-decoration: none; white-space: nowrap; cursor: pointer; }
.side a > svg, .side-sync > svg { width: 17px; height: 17px; flex: none; color: var(--ink-3); }
.side a:hover, .side-sync:hover { background: var(--hover); color: var(--ink); }
.side a[aria-current="page"] { background: var(--accent-soft); color: var(--ink); }
.side a[aria-current="page"] > svg { color: var(--accent); }
.side a b { margin-left: auto; font-weight: 600; font-size: var(--fs-xs); color: var(--ink-3); }
.side a b.hot { color: var(--warn); }
.side .brand { padding: 0; width: auto; }
.side .brand:hover { background: none; }
.search-btn .lbl { flex: 1; text-align: left; }
.side-foot { margin-top: auto; padding-top: 8px; border-top: 1px solid var(--line); display: grid; gap: 2px; }
.side-foot form { margin: 0; }
.side-sync .lbl { font-size: var(--fs-xs); color: var(--ink-3); }
.side-more { margin: 4px 0 10px; }
.side-more > summary { cursor: pointer; list-style: none; display: flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 6px; user-select: none; }
.side-more > summary::-webkit-details-marker { display: none; }
.side-more > summary:hover { color: var(--ink-2); }
.side-more[open] > summary { color: var(--ink-2); }
.side-more .side-g { margin: 2px 0 0; }
/* The places: an icon over its name, a count at its corner (hot: something waits for me there). */
.places { display: grid; gap: 4px; }
.places a { position: relative; flex-direction: column; justify-content: center; gap: 4px; padding: 9px 0 7px; font: 500 11px/1.1 var(--sans); color: var(--ink-2); text-align: center; border-radius: 10px; }
.places a > svg { width: 20px; height: 20px; color: var(--ink-3); }
.places a[aria-current] { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.places a[aria-current] > svg { color: var(--accent); }
.places a b { position: absolute; top: 4px; right: 8px; margin: 0; min-width: 16px; padding: 2px 4px; border-radius: 999px; background: var(--surface-2); border: 1px solid var(--line-2); color: var(--ink-2); font: 600 10px/1 var(--sans); font-variant-numeric: tabular-nums; }
.places a b.hot { background: var(--warn); border-color: var(--warn); color: var(--bg); }
/* The rail's foot and search: icons, their names in the tooltip. */
@media (min-width: 901px) {
  .side .search-btn { justify-content: center; width: 100%; padding: 8px 0; margin: 0 0 8px; border-radius: 10px; }
  .side .search-btn .lbl, .side .search-btn kbd, .side-foot a .lbl { display: none; }
  .side-foot a, .side-foot .side-sync { justify-content: center; padding: 8px 0; border-radius: 10px; }
  .side-foot .side-sync { position: relative; }
  /* Synced or not: the dot on the button's corner; the time is in its tooltip's place, the page's own clock. */
  .side-foot .side-sync .lbl { display: block; position: absolute; top: 5px; right: 17px; } .side-foot #synced { display: none; }
  .side .side-sheet { display: contents; } .side .side-nav { display: none; }
}
/* The top bar: the place, then its pages as tabs; it stays at the top as the page scrolls. */
.topbar { position: sticky; top: 0; z-index: 30; background: var(--bg); border-bottom: 1px solid var(--line); }
.topbar-in { max-width: 1680px; margin: 0 auto; padding: 0 32px; min-height: 50px; display: flex; align-items: center; gap: 20px; }
.topbar-place { font: 600 var(--fs-m)/1 var(--sans); color: var(--ink); white-space: nowrap; }
.place-tabs { display: flex; align-items: stretch; gap: 2px; min-width: 0; overflow-x: auto; scrollbar-width: none; align-self: stretch; }
.place-tabs a { display: flex; align-items: center; gap: 6px; padding: 0 10px; font-size: var(--fs-s); color: var(--ink-2); text-decoration: none; white-space: nowrap; border-bottom: 2px solid transparent; }
.place-tabs a:hover { color: var(--ink); }
.place-tabs a[aria-current] { color: var(--ink); font-weight: 600; border-bottom-color: var(--accent); }
.place-tabs b { font-weight: 600; font-size: var(--fs-xs); color: var(--ink-3); font-variant-numeric: tabular-nums; }
.place-tabs b.hot { color: var(--warn); }
.topbar-in:empty { display: none; }
.topbar:has(.topbar-in:empty) { display: none; }
/* The inspector (src/html.ts PEEK): a row's page beside its list, from the top of the window to the foot; the
   page column steps aside for it and the row it shows is marked. Only on a wide screen: narrower, rows just go. */
.peek { position: fixed; top: 0; right: 0; bottom: 0; z-index: 36; width: min(640px, 44vw); display: flex; flex-direction: column; background: var(--bg); border-left: 1px solid var(--line-2); box-shadow: -24px 0 48px -32px rgb(0 0 0 / .35); }
.peek[hidden] { display: none; }
.peek-bar { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 50px; padding: 0 10px 0 20px; border-bottom: 1px solid var(--line); background: var(--sky); font-size: var(--fs-s); }
.peek-full { color: var(--ink-2); text-decoration: none; } .peek-full::after { content: " ↗"; } .peek-full:hover { color: var(--ink); }
.peek-x { border: 0; background: none; width: 34px; height: 34px; border-radius: 8px; font-size: 22px; line-height: 1; color: var(--ink-2); cursor: pointer; } .peek-x:hover { background: var(--hover); color: var(--ink); }
.peek-body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 18px 20px 40px; }
.peek-body .page-head h1 { font-size: 21px; }
.peek-body .grid-2, .peek-body .grid-3 { grid-template-columns: minmax(0, 1fr); }
.peek[aria-busy="true"] .peek-body { opacity: .45; transition: opacity .15s .1s; }
html.peeking .col { margin-right: min(640px, 44vw); }
li.peeked > .item, li.peeked > details > .item, a.item.peeked { background: var(--accent-soft); box-shadow: inset 3px 0 0 var(--accent); }
@media (max-width: 1099px) { .peek { display: none; } html.peeking .col { margin-right: 0; } }
.wrap { max-width: 1680px; margin: 0 auto; padding: 0 32px; min-width: 0; width: 100%; }
@media (max-width: 900px) {
  /* Two rows, bar and page: on a short page the spare height goes to the page, never to the bar. */
  .shell { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
  .side { z-index: 40; height: auto; flex-direction: row; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 8px 14px; border-right: 0; border-bottom: 1px solid var(--line); background: var(--bg); }
  .side-top { margin: 0; flex: 1; justify-content: space-between; } .side-menu { display: inline-grid; }
  .side .brand > span { display: revert; }
  .side .search-btn { width: auto; margin: 0; } .side .search-btn .lbl, .side .search-btn kbd { display: none; }
  .places { display: none; }
  .side-nav, .side-foot { display: none; width: 100%; } .side.open .side-nav { display: flex; } .side.open .side-foot { display: grid; }
  .topbar { position: static; }
  .topbar-in:has(.place-tabs) .topbar-place { display: none; }
  .topbar-in { padding: 0 12px; min-height: 38px; gap: 10px; }
}
@media (max-width: 720px) { .wrap { padding: 0 16px; } }
/* The phone's tab bar (src/html.ts tabBar): fixed at the foot; More opens the menu in the header, which then scrolls on its own. */
.tabbar { display: none; }
.side-sheet { display: contents; }
@media (max-width: 900px) {
  body:has(.tabbar) .side-menu { display: none; }
  body:not(:has(.tabbar)) .side.open { max-height: 100dvh; overflow-y: auto; }
  /* More: the rest of the menu as a sheet above the bar, the page dimmed behind it; a tap outside closes it (app.js). */
  body:has(.tabbar) .side-sheet { display: none; }
  body:has(.tabbar) .side.open .side-sheet { display: block; position: fixed; left: 0; right: 0; bottom: calc(58px + var(--sab)); z-index: 1; max-height: calc(100dvh - 140px); overflow-y: auto; overscroll-behavior: contain; padding: 14px 16px 10px; background: var(--surface); border-top: 1px solid var(--line-2); border-radius: 16px 16px 0 0; box-shadow: 0 -16px 40px -16px rgb(0 0 0 / .5); }
  body:has(.tabbar) .side.open::before { content: ""; position: fixed; inset: 0; z-index: 0; background: rgb(0 0 0 / .45); }
  body:has(.tabbar) .side-sheet .is-tab, body:has(.tabbar) .side-sheet .all-tabs { display: none; }
  body:has(.tabbar):has(.side.open) { overflow: hidden; }
  .tabbar { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); position: fixed; left: 0; right: 0; bottom: 0; z-index: 45; background: var(--bg); border-top: 1px solid var(--line); padding: 0 env(safe-area-inset-right) var(--sab) env(safe-area-inset-left); }
  #tabs { display: contents; }
  .tabbar a, .tabbar button { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; min-width: 0; height: 58px; padding: 0 4px; border: 0; border-radius: 0; background: none; font: 500 11px/1 var(--sans); color: var(--ink-3); text-decoration: none; cursor: pointer; }
  .tabbar .tab-ico { position: relative; display: inline-flex; }
  .tabbar .tab-ico svg { width: 22px; height: 22px; }
  .tabbar .tab-lbl { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tabbar a[aria-current="page"], .tabbar button.on, .tabbar button[aria-expanded="true"] { color: var(--ink); font-weight: 600; }
  .tabbar a[aria-current="page"] svg, .tabbar button.on svg, .tabbar button[aria-expanded="true"] svg { color: var(--accent); }
  .tabbar b { position: absolute; top: -6px; left: 14px; min-width: 18px; padding: 2px 5px; border: 2px solid var(--bg); border-radius: 999px; background: var(--ink-2); color: var(--bg); font: 600 10px/1 var(--sans); text-align: center; font-variant-numeric: tabular-nums; }
  .tabbar b.hot { background: var(--warn); }
  body:has(.tabbar) .wrap { padding-bottom: calc(66px + var(--sab)); }
  body:has(.tabbar) .docks { bottom: calc(70px + var(--sab)); }
  /* A pack's dock button would float over the page above the bar: on the phone its page is in More instead. */
  body:has(.tabbar) .tdock { display: none; }
}
a.ava { text-decoration: none; }/* Search (Ctrl K): the button in the top bar, and the palette it opens (src/ui/app.js.ts) */
.search-btn { display: inline-flex; align-items: center; gap: 8px; padding: 5px 7px 5px 10px; border: 1px solid var(--line-2); border-radius: var(--r-s); background: var(--surface); color: var(--ink-3); text-decoration: none; }
.search-btn:hover { border-color: var(--accent-line); color: var(--ink-2); }
.search-btn svg { width: 15px; height: 15px; }
.search-btn kbd { font-size: 11px; }
dialog.palette { width: min(680px, calc(100vw - 32px)); max-height: 76vh; margin: 11vh auto auto; padding: 0; border: 1px solid var(--line-2); border-radius: 14px; background: var(--surface); color: var(--ink); box-shadow: 0 24px 70px -12px rgb(0 0 0 / .55); overflow: hidden; }
dialog.palette[open] { display: flex; flex-direction: column; }
dialog.palette::backdrop { background: rgb(6 13 20 / .45); }
.pal-in { display: flex; align-items: center; gap: 10px; padding: 0 14px; border-bottom: 1px solid var(--line); color: var(--ink-3); margin: 0; }
.pal-in svg { width: 17px; height: 17px; flex: none; }
dialog.palette .pal-in input { flex: 1; min-width: 0; width: auto; border: 0; border-radius: 0; background: none; color: var(--ink); font: 16px/1 var(--mono); padding: 16px 0; margin: 0; outline: none; box-shadow: none; }
dialog.palette .pal-in input::-webkit-search-cancel-button { display: none; }
.pal-list { overflow: auto; padding: 4px 0 8px; min-height: 0; }
.pal-grp { margin: 0; padding: 10px 16px 4px; font-size: 11px; letter-spacing: .1em; text-transform: uppercase; color: var(--ink-3); }
.pal-row { display: grid; grid-template-columns: 28px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 8px 16px; font-size: var(--fs-s); text-decoration: none; color: var(--ink); }
.pal-row:hover, .pal-row[aria-selected="true"] { background: var(--accent-soft); color: var(--ink); }
.pal-ic { color: var(--ink-3); text-align: center; white-space: nowrap; }
.pal-row[aria-selected="true"] .pal-ic { color: var(--accent); }
.pal-t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pal-t mark { background: none; color: var(--accent); font-weight: 700; }
.pal-s { color: var(--ink-3); font-size: var(--fs-xs); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 22rem; }
.pal-empty { margin: 0; padding: 26px 16px; text-align: center; color: var(--ink-3); font-size: var(--fs-s); }
.pal-foot { display: flex; gap: 16px; flex-wrap: wrap; padding: 8px 14px; border-top: 1px solid var(--line); color: var(--ink-3); font-size: var(--fs-xs); }
.panel .pal-list { padding: 0; }
@media (max-width: 760px) { .search-btn span, .search-btn kbd { display: none; } .pal-s { display: none; } }
.live-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--ink-3); display: inline-block; margin-right: 6px; vertical-align: 1px; }
.live-dot.on { background: var(--ok); box-shadow: 0 0 0 3px var(--ok-soft); }
.ava { width: 30px; height: 30px; border-radius: 50%; border: 1px solid var(--line-2); display: grid; place-items: center; background: var(--accent-soft); color: var(--accent); font: 600 12px/1 var(--sans); letter-spacing: .03em; }
main.page { padding: 20px 0 0; min-width: 0; }
.foot { margin-top: 28px; color: var(--line-2); }
.foot svg { display: block; width: 100%; height: 32px; }
.foot p { display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; font-size: var(--fs-xs); color: var(--ink-3); margin: 6px 0 26px; }

/* ── Briefing and horizon (home) ────────────────────────────────────────── */
.brief { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 16px 40px; padding: 2px 0 0; }
.brief > div { max-width: 66ch; }
/* What a pack puts in today.hero sits right of the greeting (its own class, its own rule). */
.brief > figure { grid-column: 2; grid-row: 1; justify-self: start; }
.brief .glance { grid-column: 1 / -1; }
.today-capture { grid-column: 1 / -1; }
.quick-capture { display: flex; gap: 8px; align-items: center; max-width: 540px; }
.quick-capture input { flex: 1 1 auto; min-width: 0; }
.today-decide { margin: 18px 0 0; border-left: 3px solid var(--accent); }
.eyebrow { font: 600 var(--fs-xs)/1 var(--sans); letter-spacing: .12em; text-transform: uppercase; color: var(--ink-3); margin: 0 0 10px; white-space: nowrap; }
.brief h1 { font: 400 34px/1.1 var(--serif); letter-spacing: -.01em; margin: 0 0 6px; }
.lede { font: 400 16px/1.5 var(--serif-text); color: var(--ink-2); margin: 0; max-width: 66ch; }
.lede a { color: var(--ink); text-decoration-thickness: 1px; }
.lede code { font-size: .78em; vertical-align: .08em; background: transparent; }
.lede a.bad { text-decoration-color: var(--bad); } .lede a.warn { text-decoration-color: var(--warn); }
/* A guest of the instance's snapshot: whose work this is, and where to sign in for their own (#544). */
.guest { margin: 10px 0 0; }
.glance { display: flex; flex-wrap: wrap; gap: 26px; margin: 0; padding: 0; }
.glance div { display: flex; flex-direction: column-reverse; gap: 2px; }
.glance dt { font: 600 11px/1.2 var(--sans); letter-spacing: .1em; text-transform: uppercase; color: var(--ink-3); }
.glance dd { margin: 0; font: 600 22px/1 var(--display); letter-spacing: -.01em; }
.horizon { margin-top: 18px; border-top: 1px solid var(--line); padding-top: 10px; }
.hz-head { display: flex; align-items: center; gap: 10px 16px; flex-wrap: wrap; margin-bottom: 2px; }
summary.hz-head { cursor: pointer; list-style: none; user-select: none; }
summary.hz-head::-webkit-details-marker { display: none; }
summary.hz-head .chev { margin-left: auto; position: static; }
details.horizon[open] > summary.hz-head { margin-bottom: 6px; }
details.horizon[open] > summary.hz-head .chev { transform: rotate(90deg); }
.hz-head h2 { font: 600 var(--fs-xs)/1 var(--sans); letter-spacing: .12em; text-transform: uppercase; color: var(--ink-3); margin-right: auto; }
.legend { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: var(--fs-xs); color: var(--ink-3); margin: 0; padding: 0; list-style: none; }
.legend svg { width: 12px; height: 12px; vertical-align: -2px; margin-right: 5px; }
.lg-mine { stroke: var(--accent); fill: var(--accent); } .lg-team { stroke: var(--ink-2); fill: var(--ink-2); } .lg-rel { fill: var(--ink-2); }
.lg-wait { fill: none; stroke: var(--warn); stroke-width: 1.6; } .lg-mark { fill: var(--accent); fill-opacity: .3; stroke: var(--accent); }
.hz-wrap { overflow-x: auto; }
.hz { display: block; width: 100%; min-width: 760px; height: auto; overflow: visible; }
.hz-nstop { stop-color: var(--night); }
.hz-stars { fill: var(--star); opacity: .85; }
.hz-farthest { fill: var(--ridge-farthest); } .hz-far { fill: var(--ridge-far); } .hz-near { fill: url(#hz-near-g); }
.hz-ng1 { stop-color: var(--ridge-near); } .hz-ng2 { stop-color: var(--ridge-deep); }
.hz-snow { fill: var(--snow); opacity: .95; } .hz-snow-far { opacity: .7; }
.hz-edge { fill: none; stroke: var(--ridge-edge); stroke-width: 1.2; stroke-linejoin: round; }
.hz-base, .hz-laneline { stroke: var(--line-2); stroke-width: 1; } .hz-laneline { stroke-dasharray: 1 4; }
.hz-tick { stroke: var(--line-2); }
.hz-axis { font: 500 11px var(--sans); fill: var(--ink-3); } .hz-axis.day { font-weight: 700; fill: var(--ink-2); } .hz-axis.now { fill: var(--accent); font-weight: 700; }
.hz-now { stroke: var(--accent); stroke-width: 1; stroke-dasharray: 2 3; }
.hz-lane { font: 600 10px var(--sans); letter-spacing: .1em; text-transform: uppercase; fill: var(--ink-3); paint-order: stroke; stroke: var(--bg); stroke-width: 5px; stroke-linejoin: round; }
.hz-sky { font: italic 11px var(--serif-text); fill: var(--ink-3); }
.hz-flag line { stroke: var(--ink-2); stroke-width: 1.1; } .hz-flag path { fill: var(--ink-2); }
.hz-flag.mine line { stroke: var(--accent); } .hz-flag.mine path { fill: var(--accent); }
.hz-flag.bot line { stroke: var(--flag-bot); } .hz-flag.bot path { fill: var(--flag-bot); }
.hz-rel { fill: var(--ink-2); } .hz-wait { fill: var(--bg); stroke: var(--warn); stroke-width: 1.6; }
.hz-mark { fill: var(--accent); fill-opacity: .28; stroke: var(--accent); stroke-width: 1; } .hz-mark.live { fill-opacity: 1; }
.hz-sun circle { fill: none; stroke: var(--accent); stroke-width: 1.4; } .hz-sun line { stroke: var(--accent); stroke-width: 1.4; stroke-linecap: round; }
.hz-peak line { stroke: var(--ink-3); stroke-width: .8; stroke-dasharray: 1.5 2.5; }
.hz-peak .t { font: 600 10.5px var(--mono); fill: var(--ink-3); } .hz-peak .d { font: 400 13px var(--serif-text); fill: var(--ink-2); }

/* ── Cards and rows ─────────────────────────────────────────────────────── */
.grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 22px; margin: 22px 0 0; align-items: start; grid-auto-flow: row dense; }
/* Today: two columns of Active Loop + Context Strip cards above a collapsible live activity log. */
.today-main { display: grid; grid-template-columns: minmax(0, 1fr); gap: 22px; margin: 18px 0 0; align-items: start; }
.today-priority { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); gap: 22px; margin: 18px 0; align-items: start; }
.today-cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 22px; align-items: start; min-width: 0; }
.today-col { display: grid; gap: 22px; align-content: start; min-width: 0; }
.stat-row { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 0 0 8px; font-size: var(--fs-xs); }
/* What's moving: collapsible full-width log below the cards; when opened, new items slide in. */
.feed { display: flex; flex-direction: column; padding-bottom: 10px; }
summary.card-h { cursor: pointer; list-style: none; user-select: none; padding-bottom: 0; align-items: center; }
summary.card-h::-webkit-details-marker { display: none; }
summary.card-h .chev { position: static; margin-left: 4px; }
.feed-cnt { margin-left: auto; font: 600 var(--fs-xs)/1 var(--mono); color: var(--ink-3); padding: 2px 7px; border: 1px solid var(--line); border-radius: 999px; }
details.feed[open] > summary.card-h { padding-bottom: 10px; }
details.feed[open] > summary.card-h .chev { transform: rotate(90deg); }
.feed-list { flex: 1; min-height: 0; max-height: 460px; overflow-y: auto; list-style: none; margin: 0 -22px; padding: 0 22px; scrollbar-width: thin; }
.fe { display: grid; grid-template-columns: 42px minmax(0, 1fr); gap: 8px; padding: 7px 0; border-top: 1px solid var(--line); font-size: var(--fs-s); }
.fe time { font: 12px/1.55 var(--mono); color: var(--ink-3); }
.fe-b { min-width: 0; }
.fe-l { margin: 0; line-height: 1.4; overflow-wrap: anywhere; color: var(--ink-2); }
.fe-l .st { margin-right: 6px; vertical-align: 1px; }
.fe-l strong { color: var(--ink); font-weight: 600; }
.fe-l a { color: var(--ink); }
.fe-m { margin: 2px 0 0; font-size: var(--fs-xs); color: var(--ink-3); }
.fe.mine .fe-l, .fe.mine .fe-l strong, .fe.mine .fe-l a { color: var(--ink-3); }
.fe.fresh { animation: fe-in .7s ease-out; }
/* Motion (WP-S5, app.js motion()): what a live swap brings in, takes away, counts up and settles. Short, and never in the way of reading. */
.fresh:not(.fe) { animation: enter .34s cubic-bezier(.2, .7, .3, 1) both; }
@keyframes enter { from { opacity: 0; transform: translateY(6px); } }
.leaving { animation: leave .18s ease-in both; pointer-events: none; }
@keyframes leave { to { opacity: 0; transform: translateY(-4px); } }
.bump { animation: bump .45s cubic-bezier(.3, 1.6, .5, 1); }
@keyframes bump { 40% { transform: scale(1.35); } }
.settled > .bubble { animation: settle 1.4s ease-out; border-radius: 6px; }
@keyframes settle { from { background: var(--accent-soft); box-shadow: 0 0 0 6px var(--accent-soft); } to { background: transparent; box-shadow: 0 0 0 6px transparent; } }
@keyframes fe-in { from { opacity: 0; transform: translateY(-8px); background: var(--accent-soft); } to { opacity: 1; transform: none; background: transparent; } }
@media (prefers-reduced-motion: reduce) { :root:not([data-motion="always"]) .fe.fresh { animation: none; } }
body:has(.docks) .feed { max-height: calc(100vh - 84px); }
.card { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r); box-shadow: var(--shadow); padding: 14px 18px 8px; min-width: 0; }
/* An opened row gets the whole width, where it is: no jump to the top. */
.card:has(.row > details[open]) { grid-column: 1 / -1; }
/* The meta goes under the title when both don't fit, rather than squeezing it onto three lines. */
.card-h { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 2px 12px; padding-bottom: 8px; }
.card-h h2 { font: 600 var(--fs-m)/1.25 var(--sans); letter-spacing: 0; }
.card-h p { margin: 0; font-size: var(--fs-s); color: var(--ink-3); white-space: nowrap; }
.card-h a { font-size: var(--fs-s); color: var(--ink-2); white-space: nowrap; }
.rows { list-style: none; margin: 0; padding: 0; }
.row { border-top: 1px solid var(--line); position: relative; }
.row > details > summary, .row > .row-link { display: block; padding: 12px 30px 12px 0; text-decoration: none; color: inherit; list-style: none; border-radius: 8px; }
.row > details > summary::-webkit-details-marker { display: none; }
.row.has-quick > details > summary { padding-right: 118px; }
.row > details > summary:hover .row-t, .row > .row-link:hover .row-t { color: var(--accent); }
.row-k { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; font: 600 var(--fs-s)/1.3 var(--sans); color: var(--ink-2); }
.row-t { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; font-size: var(--fs-m); line-height: 1.38; margin-top: 2px; color: var(--ink); overflow-wrap: anywhere; }
.row-x { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; font-size: var(--fs-s); color: var(--ink-2); margin-top: 3px; overflow-wrap: anywhere; }
.row-m { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: var(--fs-xs); color: var(--ink-3); margin-top: 6px; }
.sha { font: 400 11px var(--mono); color: var(--ink-3); }
/* Stacked PRs (/stacks): a chain, bottom first; a branch steps right. */
ol.stack { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 2px; border-left: 2px solid var(--line-2); }
.stack-pr { display: flex; gap: 12px; align-items: flex-start; padding: 9px 12px; }
.stack-pr + .stack-pr { border-top: 1px solid var(--line); }
.stack-pr.lane-0 { margin-left: 0; } .stack-pr.lane-1 { margin-left: 22px; } .stack-pr.lane-2 { margin-left: 44px; } .stack-pr.lane-3 { margin-left: 66px; }
.stack-pos { flex: none; min-width: 34px; font: 600 12px/20px var(--mono); color: var(--ink-3); }
.stack-main { display: grid; gap: 3px; min-width: 0; }
.stack-title a { color: var(--ink); text-decoration: none; } .stack-title a:hover { text-decoration: underline; }
.stack-line { font-size: var(--fs-s); color: var(--ink-3); overflow-wrap: anywhere; }
.stack-line code { font: 12px var(--mono); }
.stack-wait { color: var(--warn); }
.stack-pills { display: flex; flex-wrap: wrap; gap: 4px; }
.stack-order { margin: 6px 0 0; font-size: var(--fs-s); }
.stack-red { color: var(--bad); }
/* Which AI harness an agent runs in: a quiet tag, not a status (solid Claude Code, dashed Copilot · omp, dotted Copilot CLI). */
.harness { --hn: var(--ink-3); display: inline-block; margin-left: 7px; padding: 0 7px; border: 1px solid color-mix(in srgb, var(--hn) 50%, var(--surface)); border-radius: 999px; background: color-mix(in srgb, var(--hn) 10%, var(--surface)); font: 600 11px/17px var(--sans); color: color-mix(in srgb, var(--hn) 62%, var(--ink)); white-space: nowrap; vertical-align: 1px; }
.harness.claude { --hn: var(--hn-claude); } .harness.codex { --hn: var(--hn-codex); } .harness.agy { --hn: var(--hn-agy); }
.harness.omp { --hn: var(--hn-omp); border-style: dashed; } .harness.copilot { --hn: var(--hn-copilot); border-style: dotted; }
.harness-g { margin-right: 4px; font-weight: 400; }
.harness-m { font-weight: 400; color: var(--ink-3); }
.page-head .harness { margin: 0 4px 0 0; }
.chev { position: absolute; right: 4px; top: 16px; width: 8px; height: 8px; border-right: 1.5px solid var(--ink-3); border-bottom: 1.5px solid var(--ink-3); transform: rotate(45deg); transition: transform .15s; }
details[open] > summary .chev { transform: rotate(225deg); top: 20px; }
.quick { position: absolute; right: 26px; top: 10px; margin: 0; }
.row:has(> details[open]) .quick { display: none; }
.row > details[open] > summary { padding-bottom: 6px; }
.row:has(> details[open]) { border-top-color: var(--line-2); }
.st { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; }
.st i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; flex: none; }
.st.ok { color: var(--ok); } .st.warn { color: var(--warn); } .st.bad { color: var(--bad); } .st.acc { color: var(--accent); } .st.mute { color: var(--ink-3); font-weight: 500; }
.breathe { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--ink-3); }
.breathe.warn { background: var(--warn); box-shadow: 0 0 0 4px var(--warn-soft); }
.breathe.bad { background: var(--bad); box-shadow: 0 0 0 4px var(--bad-soft); }
.breathe.busy { background: var(--accent); box-shadow: 0 0 0 4px var(--accent-soft); animation: breathe 2.4s ease-in-out infinite; }
.breathe.idle { background: transparent; border: 1.5px solid var(--ink-3); }
@keyframes breathe { 50% { box-shadow: 0 0 0 7px transparent; } }
.sub-h { font: 600 11px/1 var(--sans); letter-spacing: .1em; text-transform: uppercase; color: var(--ink-3); margin: 14px 0 4px; padding-top: 12px; border-top: 1px solid var(--line); }
.cnt { font-weight: 500; letter-spacing: .04em; margin-left: 4px; }
.shipped { list-style: none; margin: 0 0 8px; padding: 0; font-size: var(--fs-s); }
.shipped li { display: grid; grid-template-columns: 46px auto minmax(0, 1fr); gap: 8px; align-items: baseline; padding: 4px 0; }
.shipped time { font: 12px var(--mono); color: var(--ink-3); }
.shipped b { font-weight: 600; color: var(--ink-2); }
.shipped .tag { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink-3); }
.card-f { border-top: 1px solid var(--line); padding: 11px 0 6px; font-size: var(--fs-s); color: var(--ink-3); display: flex; justify-content: space-between; gap: 10px; }
.card-f a { color: var(--ink-2); white-space: nowrap; }
.expand { padding: 4px 0 20px; display: grid; gap: 4px; min-width: 0; }
.expand > * { min-width: 0; }
.facts { margin: 0 0 14px; display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 10px 16px; font-size: var(--fs-s); }
.facts dt { font: 600 11px/1.6 var(--sans); letter-spacing: .08em; text-transform: uppercase; color: var(--ink-3); }
.facts dd { margin: 0; color: var(--ink-2); min-width: 0; overflow-wrap: anywhere; }
.facts .quote { font: italic 15px/1.45 var(--serif-text); color: var(--ink); }
.wts { list-style: none; margin: 0; padding: 0; font-size: var(--fs-s); }
.wts li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 10px; padding: 7px 0; border-top: 1px solid var(--line); }
.wt-n { font: 12.5px var(--mono); color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wt-b { grid-column: 1; color: var(--ink-3); font-size: var(--fs-xs); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wt-t { grid-row: 1; grid-column: 2; font-size: var(--fs-xs); color: var(--ink-3); }
.setup { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 14px; align-items: start; background: var(--surface-2); border: 1px dashed var(--line-2); border-radius: 12px; padding: 14px; margin: 6px 0 10px; }
.setup svg { width: 30px; height: 22px; color: var(--ink-3); grid-row: span 2; margin-top: 2px; }
.setup p { margin: 0; font-size: var(--fs-s); color: var(--ink-2); }
.notes { font-size: var(--fs-s); color: var(--ink-2); margin: 0 0 8px; }
/* A pack's ingest tokens on Settings (src/packs/ingest.ts). */
.ingest { margin-top: 12px; }
/* Settings → Look (src/pages/layout.ts): each setting a row of choices to see and click, a radio each. */
form.look { display: grid; gap: 16px; }
.choices { border: 0; margin: 0; padding: 0; min-width: 0; }
.choices > legend { font: 600 11px/1.2 var(--sans); letter-spacing: .08em; text-transform: uppercase; color: var(--ink-2); padding: 0; margin-bottom: 8px; }
.choice-row { display: grid; grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr)); gap: 8px; }
.choices.seg .choice-row { display: inline-grid; grid-template-columns: none; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 0; max-width: 100%; }
.choice { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border: 1px solid var(--control); border-radius: 10px; background: var(--surface); cursor: pointer; min-width: 0; }
.choice:hover { background: var(--hover); }
.choice:has(input:checked) { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); background: var(--accent-soft); }
.choice:has(input:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
.choice-name { min-width: 0; overflow-wrap: anywhere; line-height: 1.25; }
.choice-name .t3 { display: block; font-size: var(--fs-s); }
.choices.seg .choice { border-radius: 0; margin-left: -1px; padding: 8px 12px; flex-direction: column; justify-content: flex-end; gap: 6px; text-align: center; }
.choices.seg .sample { height: 22px; display: flex; align-items: flex-end; justify-content: center; }
.choices.seg .sample.lh { display: grid; align-content: end; justify-content: stretch; margin: 0 auto; }
.choices.seg .choice-name { font-size: var(--fs-s); overflow-wrap: normal; }
@media (max-width: 480px) { .choices.seg .choice { padding: 8px 6px; } }
.choices.seg .choice:first-child { border-radius: 10px 0 0 10px; margin-left: 0; }
.choices.seg .choice:last-child { border-radius: 0 10px 10px 0; }
.choices.seg .choice:has(input:checked) { position: relative; }
.sw { flex: none; display: inline-block; border: 1px solid var(--line); }
.sw-theme { width: 34px; height: 24px; border-radius: 6px; background: var(--sw-bg); position: relative; overflow: hidden; }
.sw-theme::before { content: ""; position: absolute; left: 5px; top: 5px; right: 5px; height: 6px; border-radius: 2px; background: var(--sw-ink); opacity: .85; }
.sw-theme::after { content: ""; position: absolute; left: 5px; bottom: 5px; width: 12px; height: 5px; border-radius: 2px; background: var(--sw-accent); }
${SWATCH_CSS}
.sample { flex: none; color: var(--ink); line-height: 1; }
.font-mono { font-family: var(--nordwand); font-size: 18px; }
.font-sans { font-family: var(--sans-system); font-size: 18px; }
.font-serif { font-family: Charter, "Bitstream Charter", "Iowan Old Style", Georgia, Cambria, serif; font-size: 18px; }
.size-small { font-size: 12px; } .size-default { font-size: 15px; } .size-large { font-size: 18px; } .size-larger { font-size: 21px; }
.sample.lh { display: grid; align-content: end; width: 22px; }
.sample.lh i { display: block; height: 2px; background: var(--ink-2); border-radius: 1px; }
.lh-tight { gap: 2px; } .lh-default { gap: 4px; } .lh-loose { gap: 6px; }
/* Settings (src/pages/settings.ts): the search on its overview, and what an area has changed from the default. */
form.settings-find { display: flex; gap: .6rem; align-items: center; margin: 0 0 16px; }
form.settings-find input { flex: 1; min-width: 0; }
.settings-changed { font-size: var(--fs-s); color: var(--ink-2); margin: 0 0 14px; }
/* Settings → Writes (src/pages/writes.ts). */
.writes fieldset { border: 0; padding: 0; margin: 0 0 10px; }
.writes legend { font-weight: 600; font-size: var(--fs-s); margin-bottom: 4px; }
.write-row { display: block; padding: 3px 0; }
/* Bulk writes (kit BulkBar, Pick). */
.bulk { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--line); }
.pick { margin: 0 8px 0 0; width: 16px; height: 16px; vertical-align: middle; }
.ingest h3 { font-size: var(--fs-s); margin: 0 0 6px; }
.ingest-new { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; margin-top: 8px; }
code.secret { user-select: all; overflow-wrap: anywhere; }
/* A panel's description line. */
.panel-note { padding: 0 0 10px; margin: 0; color: var(--ink-2); font-size: var(--fs-s); }

/* ── The kit, in the morning view's language ────────────────────────────── */
.page-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 1rem; flex-wrap: wrap; margin: 0 0 14px; }
.page-head .titles { min-width: 0; }
.page-head h1 { font: 600 26px/1.15 var(--sans); letter-spacing: -.01em; }
.page-head .sub { font: 400 var(--fs-m)/1.45 var(--sans); color: var(--ink-2); margin: 4px 0 0; max-width: 80ch; }
.page-head .actions { display: flex; gap: .5rem; flex-wrap: wrap; align-items: center; }
.page-head.crumbed { display: block; }
.head-top { display: flex; align-items: center; justify-content: space-between; gap: .5rem 1rem; flex-wrap: wrap; margin: 0 0 12px; min-height: 32px; }
.head-top .crumbs { margin: 0; }
.crumbs { font: 600 var(--fs-xs)/1 var(--sans); letter-spacing: .12em; text-transform: uppercase; color: var(--ink-3); margin: 0 0 8px; display: flex; gap: .4rem; }
.crumbs a { text-decoration: none; } .crumbs .sep { color: var(--line-2); }
.toolbar { margin: -6px 0 16px; }
/* One row: tabs that don't fit scroll sideways (app.js brings the current one into view). The line
   under them is a shadow, so the scroll box doesn't clip the current tab's underline. */
.tabs { display: flex; gap: 22px; overflow-x: auto; scrollbar-width: none; box-shadow: inset 0 -1px var(--line); font-size: var(--fs-s); }
.tabs::-webkit-scrollbar { display: none; }
.tabs a { flex: none; white-space: nowrap; text-decoration: none; color: var(--ink-2); padding: 8px 0; border-bottom: 2px solid transparent; }
.tabs a[aria-current] { color: var(--ink); border-bottom-color: var(--accent); }
.tabs .n { color: var(--ink-3); font-weight: 600; margin-left: 4px; }
.tabs .sep { flex: none; width: 1px; background: var(--line); }
/* What a pack draws sits in a box of its own (src/packs/guard.ts): nothing in it can push the page wider than the
   screen. Its width is clipped at the box (with room for shadows and focus rings), media and code fit it, long words wrap.
   Layout containment makes it the frame for anything fixed or absolute inside, and its own stacking context: a pack's overlay
   covers its box, never the page or core's bars (a <dialog> or popover still opens in the top layer). */
.pack-box { min-width: 0; max-width: 100%; overflow-x: clip; overflow-clip-margin: 16px; overflow-wrap: break-word; contain: layout; }
/* Zero specificity: a pack's own sizes win. */
:where(.pack-box) :where(img, video, canvas, iframe, svg) { max-width: 100%; }
:where(.pack-box) :where(img, video) { height: auto; }
:where(.pack-box) :where(pre) { max-width: 100%; overflow-x: auto; }
.pack-broke { margin: 0.25rem 0; font-size: var(--fs-s); }
.panel { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r); box-shadow: var(--shadow); padding: 12px 18px 6px; margin: 0 0 16px; min-width: 0; }
.panel-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; padding-bottom: 8px; }
.panel-head h2 { font: 600 var(--fs-m)/1.25 var(--sans); }
.panel-head .meta { font-size: var(--fs-s); color: var(--ink-3); }
.panel-head .actions { margin-left: auto; display: flex; gap: .5rem; font-size: var(--fs-s); }
.panel-body { min-width: 0; }
.panel-body.flush { margin: 0; }
.panel-foot { border-top: 1px solid var(--line); padding: 11px 0 6px; font-size: var(--fs-s); color: var(--ink-3); }
.pill { display: inline-flex; align-items: center; gap: .3rem; font: 600 var(--fs-xs)/1.5 var(--sans); padding: 0 .5rem; border-radius: 999px; background: var(--surface-2); color: var(--ink-2); border: 1px solid var(--line); white-space: nowrap; }
.pill.ok { color: var(--ok); background: var(--ok-soft); border-color: transparent; }
.pill.warn { color: var(--warn); background: var(--warn-soft); border-color: transparent; }
.pill.bad { color: var(--bad); background: var(--bad-soft); border-color: transparent; }
.pill.accent { color: var(--accent); background: var(--accent-soft); border-color: transparent; }
.pills { display: inline-flex; flex-wrap: wrap; gap: .3rem; }
.dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--ink-3); flex: none; vertical-align: .05em; }
.dot.ok { background: var(--ok); box-shadow: 0 0 0 3px var(--ok-soft); }
.dot.warn { background: var(--warn); box-shadow: 0 0 0 3px var(--warn-soft); }
.dot.bad { background: var(--bad); box-shadow: 0 0 0 3px var(--bad-soft); }
.dot.accent { background: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.notice { display: flex; gap: 12px; align-items: flex-start; padding: 12px 16px; border-radius: var(--r); border: 1px solid var(--line); background: var(--surface-2); margin: 0 0 16px; color: var(--ink-2); }
.notice > div { min-width: 0; } .notice p:first-child { margin-top: 0; } .notice p:last-child { margin-bottom: 0; }
.notice svg { width: 18px; height: 18px; color: var(--ink-3); margin-top: 2px; }
.notice.ok { background: var(--ok-soft); border-color: color-mix(in srgb, var(--ok) 30%, transparent); } .notice.ok svg { color: var(--ok); }
.notice.warn { background: var(--warn-soft); border-color: color-mix(in srgb, var(--warn) 40%, transparent); } .notice.warn svg { color: var(--warn); }
.notice.bad { background: var(--bad-soft); border-color: color-mix(in srgb, var(--bad) 35%, transparent); } .notice.bad svg { color: var(--bad); }
.notice.accent { background: var(--accent-soft); border-color: var(--accent-line); } .notice.accent svg { color: var(--accent); }
.empty { color: var(--ink-3); padding: 1.6rem 0 1.2rem; font: italic 15px/1.5 var(--serif-text); }
.empty strong { display: block; font: 400 18px/1.3 var(--serif); font-style: normal; color: var(--ink-2); margin-bottom: .15rem; }
ul.list { list-style: none; margin: 0; padding: 0; }
ul.list > li { border-top: 1px solid var(--line); }
.check-rows { border: 0; margin: 0; padding: 0; min-width: 0; display: grid; }
.check-rows > legend { padding: 0 0 6px; }
.check-row { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 12px; align-items: baseline; padding: 11px 2px; border-top: 1px solid var(--line); cursor: pointer; }
.check-row input { accent-color: var(--accent); margin: 0; }
.check-row b { font-weight: 600; overflow-wrap: anywhere; }
.check-row small { display: block; color: var(--ink-3); font-size: 13px; }
.check-row:hover b { color: var(--accent); }
.item { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 0 .9rem; align-items: start; padding: 9px 0; text-decoration: none; color: inherit; }
a.item:hover .title { color: var(--accent); }
.item > .lead { padding-top: .25rem; display: flex; align-items: center; min-width: 8px; }
.item > .main { min-width: 0; display: block; }
.item .title { display: flex; flex-wrap: wrap; gap: .15rem .5rem; align-items: baseline; min-width: 0; font-size: var(--fs-m); overflow-wrap: anywhere; }
.item .title > strong, .item .title > .name { overflow-wrap: anywhere; min-width: 0; font-weight: 600; }
.item .title a { text-decoration: none; overflow-wrap: anywhere; min-width: 0; } .item .title a:hover { text-decoration: underline; }
.item .line { display: block; color: var(--ink-3); font-size: var(--fs-s); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item .clamp { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; color: var(--ink-2); font-size: var(--fs-s); margin-top: 3px; overflow-wrap: anywhere; }
.item > .trail { text-align: right; color: var(--ink-3); font-size: var(--fs-xs); white-space: nowrap; padding-top: .2rem; display: flex; flex-direction: column; align-items: flex-end; gap: .15rem; }
.item.quiet .title, .item.quiet .line { color: var(--ink-3); }
.item .more { display: flex; flex-direction: column; gap: .3rem; margin-top: .45rem; min-width: 0; }
.item .more .recap { font: italic 15px/1.45 var(--serif-text); color: var(--ink); border-left: 2px solid var(--accent-line); padding-left: .7rem; overflow-wrap: anywhere; }
.item .more .asked { font: var(--fs-xs)/1.5 var(--mono); color: var(--ink-3); overflow-wrap: anywhere; }
.item .more .links { display: flex; flex-wrap: wrap; gap: .25rem 1rem; font-size: var(--fs-s); }
.item .more .resume { font-size: var(--fs-xs); color: var(--ink-3); overflow-wrap: anywhere; }
.item .more .actions { display: flex; flex-wrap: wrap; gap: .5rem; align-items: flex-start; margin-top: .25rem; }
.item .more .actions form { margin: 0; }
.kind { font: 600 11px/1.3 var(--sans); letter-spacing: .08em; text-transform: uppercase; color: var(--ink-3); min-width: 4.4rem; padding-top: .15rem; }
.kind.bad { color: var(--bad); } .kind.warn { color: var(--warn); } .kind.accent { color: var(--accent); } .kind.ok { color: var(--ok); } .kind.neutral { color: var(--ink-3); }
dl.kv { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: .45rem 1.2rem; margin: .25rem 0 .75rem; font-size: var(--fs-s); }
dl.kv dt { font: 600 11px/1.7 var(--sans); letter-spacing: .08em; text-transform: uppercase; color: var(--ink-3); }
dl.kv dd { margin: 0; color: var(--ink-2); overflow-wrap: anywhere; min-width: 0; }
/* In a narrow card (Today's columns), long chips shorten and paths wrap instead of running out of it. */
dl.kv .pills { max-width: 100%; }
dl.kv .pill { display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; vertical-align: middle; }
dl.kv .area { white-space: normal; flex-wrap: wrap; overflow-wrap: anywhere; }
@media (max-width: 40rem) { dl.kv { grid-template-columns: minmax(0, 1fr); gap: .1rem; } dl.kv dd { margin-bottom: .6rem; } }
.table-wrap { overflow-x: auto; }
table.data { width: 100%; border-collapse: collapse; font-size: var(--fs-s); }
table.data th { text-align: left; font: 600 11px/1.2 var(--sans); letter-spacing: .08em; text-transform: uppercase; color: var(--ink-3); padding: .5rem .6rem; border-bottom: 1px solid var(--line-2); white-space: nowrap; }
table.data td { padding: .5rem .6rem; border-bottom: 1px solid var(--line); vertical-align: top; }
table.data tr:last-child td { border-bottom: 0; }
/* Tables that scroll inside the page, query results as monospace cells (a pack's: Data). */
.sheet { overflow: auto; max-height: 70vh; }
table.data.cells td { font: var(--fs-xs)/1.45 var(--mono); white-space: pre; max-width: 28rem; overflow: hidden; text-overflow: ellipsis; }
table.data.cells thead th { position: sticky; top: 0; background: var(--surface); }
form.query textarea { font-family: var(--mono); font-size: var(--fs-s); }
.sqlc { display: flex; flex-wrap: wrap; gap: 4px; list-style: none; margin: 4px 0 0; padding: 4px; border: 1px solid var(--line-2); border-radius: var(--r-s); background: var(--surface); }
.sqlc[hidden] { display: none; }
.sqlc li { padding: 2px 8px; border-radius: var(--r-s); font: var(--fs-xs)/1.6 var(--mono); color: var(--ink-2); cursor: pointer; }
.sqlc li:hover { background: var(--hover); color: var(--ink); }
.sqlc li.on { background: var(--accent-soft); color: var(--accent); }
.sqlc .k { margin-left: 6px; color: var(--ink-3); }
form.find { display: flex; gap: .75rem; align-items: flex-end; margin: 0 0 22px; }
form.find .field { flex: 1; margin: 0; }
td.num, th.num, table.data .num { text-align: right; white-space: nowrap; }
pre.code, pre.output { font: var(--fs-xs)/1.55 var(--mono); background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--r-s); padding: .7rem .9rem; margin: .5rem 0; overflow-x: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
.buttons { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
/* hidden means hidden: a display rule below (buttons are inline-flex) would otherwise beat the browser's own. */
[hidden] { display: none !important; }
button, .btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; font: 600 var(--fs-s)/1 var(--sans); padding: 9px 14px; border-radius: var(--r-s);
  border: 1px solid var(--line-2); background: var(--surface); color: var(--ink); cursor: pointer; text-decoration: none; white-space: nowrap; }
button:hover, .btn:hover { border-color: var(--accent); color: var(--accent); }
button.primary, .btn.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
button.primary:hover, .btn.primary:hover { filter: brightness(1.08); color: var(--accent-ink); }
button.danger, .btn.danger { color: var(--bad); border-color: color-mix(in srgb, var(--bad) 45%, var(--line)); }
button.danger:hover, .btn.danger:hover { background: var(--bad-soft); border-color: var(--bad); color: var(--bad); }
button.ghost, .btn.ghost { border-color: transparent; background: transparent; color: var(--ink-2); }
button.ghost:hover, .btn.ghost:hover { background: var(--hover); color: var(--ink); }
button.sm, .btn.sm { padding: 6px 11px; font-size: var(--fs-xs); }
button.copy { padding: 2px 7px; margin-left: .4rem; font-size: 11px; vertical-align: .1em; }
button svg, .btn svg { width: 15px; height: 15px; }
.field { display: flex; flex-direction: column; gap: .3rem; margin: 0 0 .9rem; }
.field > .label { font: 600 11px/1.2 var(--sans); letter-spacing: .08em; text-transform: uppercase; color: var(--ink-2); }
.field > .hint { color: var(--ink-3); font-size: var(--fs-s); }
.field > fieldset { border: 0; padding: 0; margin: .2rem 0 0; min-width: 0; }
.field > fieldset > legend { padding: 0; font-size: var(--fs-s); color: var(--ink-2); }
/* The new-session form's options for one harness (#236): its fields sit in the row as if loose. */
.harness-opts { border: 0; padding: 0; margin: 0; min-width: 0; }
/* Two agents on one prompt, side by side (#242). */
/* Watch (src/packs/core/agents/session.view.ts watchPage): the runs going now, a column each, what each said
   last scrolling inside it, its reply box and buttons at its foot. One waiting for my OK is edged amber. */
.watch-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 14px; align-items: stretch; }
.watch-col { display: flex; flex-direction: column; min-width: 0; height: calc(100vh - 230px); min-height: 420px; background: var(--surface); border: 1px solid var(--line); border-radius: var(--r); box-shadow: var(--shadow); }
.watch-col.is-waiting { border-color: var(--warn); box-shadow: 0 0 0 1px var(--warn); }
.watch-h { padding: 12px 16px 10px; border-bottom: 1px solid var(--line); }
.watch-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin: 0 0 6px; }
.watch-h h2 { font: 600 var(--fs-m)/1.3 var(--sans); margin: 0 0 2px; }
.watch-h h2 a { color: var(--ink); text-decoration: none; } .watch-h h2 a:hover { text-decoration: underline; }
.watch-h p { margin: 0; font-size: var(--fs-xs); }
.watch-said { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 10px 16px; font-size: var(--fs-s); }
.watch-f { padding: 10px 16px 12px; border-top: 1px solid var(--line); display: grid; gap: 8px; }
.watch-reply { display: flex; gap: 8px; align-items: flex-end; margin: 0; }
.watch-reply textarea { flex: 1; min-width: 0; min-height: 40px; padding: 8px 10px; font-size: var(--fs-s); }
.watch-f .buttons { display: flex; gap: 6px; flex-wrap: wrap; margin: 0; }
@media (max-width: 900px) { .watch-col { height: auto; min-height: 0; } .watch-said { max-height: 50vh; } }
/* Live run tray on Agents (src/packs/core/agents/view.ts liveTray): waiting tiles first, snap-scroll on phones. */
.run-tray { margin: 0 0 16px; }
.run-tray-h { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 10px; margin: 0 0 10px; }
.run-tray-h h2 { font: 600 var(--fs-m)/1.25 var(--sans); }
.run-tray-h .meta { font-size: var(--fs-s); color: var(--ink-3); }
.run-tray-h a { margin-left: auto; text-decoration: none; }
.run-tray-h a:hover { text-decoration: underline; }
.run-tray-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 12px; }
.tray-card { display: flex; flex-direction: column; gap: 6px; min-width: 0; padding: 12px 14px; background: var(--surface); border: 1px solid var(--line); border-radius: var(--r); box-shadow: var(--shadow); }
.tray-card.is-waiting { border-color: var(--warn); background: color-mix(in srgb, var(--warn-soft) 30%, var(--surface)); }
.tray-top { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.tray-age { margin-left: auto; font: var(--fs-xs)/1 var(--mono); color: var(--ink-3); white-space: nowrap; }
.tray-title { font: 600 var(--fs-m)/1.3 var(--sans); overflow-wrap: anywhere; }
.tray-title a { color: var(--ink); text-decoration: none; }
.tray-title a:hover { color: var(--accent); text-decoration: underline; }
.tray-meta { font: var(--fs-xs)/1.35 var(--mono); color: var(--ink-3); overflow-wrap: anywhere; }
.tray-snip { margin: 0; font: var(--fs-s)/1.4 var(--mono); color: var(--ink-2); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.tray-foot { margin-top: auto; padding-top: 6px; border-top: 1px solid var(--line); display: flex; align-items: center; justify-content: space-between; gap: 8px; font: var(--fs-xs)/1 var(--mono); color: var(--ink-3); }
.tray-act form { margin: 0; }
@media (max-width: 720px) {
  .run-tray-grid { display: flex; overflow-x: auto; scroll-snap-type: x mandatory; gap: 10px; padding-bottom: 4px; }
  .tray-card { flex: 0 0 min(86vw, 310px); scroll-snap-align: start; }
}
.pair-prompt { margin: 0 0 14px; }
.pair-stats { margin: 0 0 4px; }
.pair-said { max-height: 60vh; overflow: auto; border-top: 1px solid var(--line); padding-top: 10px; margin-top: 10px; }
.harness-opts:not([hidden]) { display: contents; }
label.check { display: inline-flex; gap: .4rem; align-items: center; margin: .15rem 1.1rem .15rem 0; font-size: var(--fs-s); }
.fields { display: flex; flex-wrap: wrap; gap: 0 1rem; align-items: flex-end; }
.fields > .field { flex: 1 1 11rem; min-width: 0; }
/* Label, input and hint forms: the three parts of each field share rows with its neighbours, so inputs line up whatever the label or hint length. */
.pr-views { margin: 0 0 16px; }
/* The PR list's filters: one row of small dropdowns that apply as they change (app.js data-autofilter); Apply only without script. */
.pr-filter { margin: 0 0 .6rem; }
.pr-filter .fields { gap: 6px 14px; align-items: center; }
.pr-filter .fields > .field { flex: 0 1 auto; flex-direction: row; align-items: center; gap: 6px; margin: 0; min-width: 0; }
.pr-filter .field > .label { letter-spacing: .06em; color: var(--ink-3); }
.pr-filter select { min-height: 32px; padding: 4px 30px 4px 11px; font-size: var(--fs-s); border-radius: 999px; max-width: 14rem; }
.pr-filter .field.buttons { flex: 0 0 auto; flex-direction: row; }
.fields.aligned { display: grid; grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr)); align-items: start; }
.fields.aligned > .field { display: grid; grid-row: span 3; grid-template-rows: subgrid; row-gap: .3rem; }
.fields.aligned > .field > .label { align-self: end; }
/* Settings → Layout: a card, its column, its place. */
.layout-rows { display: grid; gap: .4rem; margin: 0 0 .9rem; }
.layout-row { display: grid; grid-template-columns: minmax(0, 1fr) 7.5rem 4.5rem; gap: .6rem; align-items: center; }
.layout-row > span { overflow-wrap: anywhere; min-width: 0; }
input[type=text], input[type=search], input[type=email], input[type=number], input:not([type]), select, textarea {
  font: var(--fs-m)/1.4 var(--sans); color: var(--ink); background: var(--surface); border: 1px solid var(--control); border-radius: var(--r-s); padding: 9px 12px; max-width: 100%; }
textarea { width: 100%; resize: vertical; }
input::placeholder, textarea::placeholder { color: var(--ink-3); }
/* A dropdown, where one is the right control: its own chevron (two gradients, no image), room for it,
   a hover, and the text cut short rather than wrapped. Where the browser lets the list itself be styled
   (appearance: base-select), the open list is a panel in the theme: surface, line, shadow, the picked one marked. */
select { appearance: none; -webkit-appearance: none; cursor: pointer; min-height: 40px; padding-right: 34px; text-overflow: ellipsis; white-space: nowrap; overflow: hidden;
  background-image: linear-gradient(45deg, transparent 50%, var(--ink-2) 50%), linear-gradient(135deg, var(--ink-2) 50%, transparent 50%);
  background-position: calc(100% - 17px) 50%, calc(100% - 12px) 50%; background-size: 5px 5px; background-repeat: no-repeat; }
select:hover:not(:disabled) { border-color: var(--accent); background-color: var(--hover); }
select:disabled { cursor: not-allowed; opacity: .6; }
@supports (appearance: base-select) {
  select, ::picker(select) { appearance: base-select; }
  select { background-image: none; display: inline-flex; align-items: center; gap: 8px; }
  select::picker-icon { content: ""; width: 7px; height: 7px; margin-left: auto; border: solid var(--ink-2); border-width: 0 1.5px 1.5px 0; transform: translateY(-2px) rotate(45deg); transition: transform .15s ease; }
  select:open::picker-icon { transform: translateY(2px) rotate(-135deg); }
  select > button { all: unset; }
  ::picker(select) { background: var(--surface); color: var(--ink); border: 1px solid var(--line-2); border-radius: var(--r-s); box-shadow: var(--shadow); padding: 4px; margin-top: 4px; max-height: min(60vh, 22rem); overflow-y: auto; }
  select option { padding: 8px 10px; border-radius: calc(var(--r-s) - 2px); white-space: normal; gap: 8px; }
  select option:hover, select option:focus-visible { background: var(--hover); outline: none; }
  select option:checked { background: var(--accent-soft); color: var(--ink); font-weight: 600; }
  select option::checkmark { color: var(--accent); }
}
input:focus, select:focus, textarea:focus { outline: 2px solid color-mix(in srgb, var(--accent) 35%, transparent); outline-offset: 0; border-color: var(--accent); }
form.post { display: inline-block; margin: 0; }
details.confirm { display: inline-block; margin: 0; }
details.confirm > summary { list-style: none; display: inline-flex; align-items: center; gap: 6px; font: 600 var(--fs-s)/1 var(--sans); padding: 9px 14px; border-radius: var(--r-s); border: 1px solid var(--line-2); background: var(--surface); color: var(--ink); white-space: nowrap; }
details.confirm > summary::-webkit-details-marker { display: none; }
details.confirm > summary:hover, details.confirm[open] > summary { border-color: var(--accent); color: var(--accent); }
details.confirm .confirm-body { margin-top: .5rem; padding: .8rem .9rem; border: 1px solid var(--line); border-radius: 12px; background: var(--surface-2); max-width: 30rem; }
details.confirm .confirm-body p { margin: 0 0 .6rem; color: var(--ink-2); font-size: var(--fs-s); }
.quick details.confirm > summary { padding: 6px 11px; font-size: var(--fs-xs); }
.quick details.confirm .confirm-body { position: absolute; right: 0; z-index: 3; width: 22rem; box-shadow: var(--shadow); background: var(--surface); }
.item > .trail details.confirm { position: relative; }
.item > .trail details.confirm .confirm-body { position: absolute; right: 0; z-index: 3; width: min(22rem, calc(100vw - 32px)); white-space: normal; text-align: left; font-size: var(--fs-s); box-shadow: var(--shadow); background: var(--surface); }
details.thread { margin: 0; }
details.thread > summary.item { list-style: none; }
details.thread > summary.item::-webkit-details-marker { display: none; }
details.thread > summary.item:hover .title { color: var(--accent); }
details.thread > .thread-body { padding: 4px 0 18px; }
dialog.keys { border: 1px solid var(--line-2); border-radius: var(--r); background: var(--surface); color: var(--ink); padding: 1rem 1.25rem; min-width: 16rem; box-shadow: var(--shadow); }
dialog.keys::backdrop { background: rgb(0 0 0 / .3); }
dialog.keys h2 { font: 400 var(--fs-l) var(--serif); margin: 0 0 .6rem; }
dialog.keys dl { display: grid; grid-template-columns: max-content 1fr; gap: .35rem 1rem; margin: 0 0 .9rem; }
dialog.keys dd { margin: 0; color: var(--ink-2); }
dialog.keys { max-width: min(46rem, calc(100vw - 32px)); max-height: 86vh; overflow: auto; }
dialog.keys h3 { font: 600 var(--fs-xs)/1.3 var(--sans); text-transform: uppercase; letter-spacing: .06em; color: var(--ink-3); margin: 0 0 .45rem; }
.key-groups { display: grid; grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr)); gap: .4rem 1.6rem; }
/* Long pages: stops to move between (J / K, ] / [), a rail at the right edge, the outline (o). */
[data-stop] { scroll-margin-top: 14px; }
[data-stop]:focus { outline: none; }
.dfile [data-stop] { scroll-margin-top: 60px; }
.landed { animation: landed 1.3s ease-out; }
@keyframes landed { from { outline: 2px solid var(--accent); outline-offset: 3px; } to { outline: 2px solid transparent; outline-offset: 3px; } }
.rail { position: fixed; z-index: 55; right: 10px; top: 50%; transform: translateY(-50%); display: flex; flex-direction: column; gap: 2px; padding: 4px; border: 1px solid var(--line); border-radius: 999px; background: color-mix(in srgb, var(--surface) 90%, transparent); box-shadow: var(--shadow); }
.rail[hidden] { display: none; }
.rail .rail-b { min-width: 32px; padding: 7px 4px; border: 0; border-radius: 999px; background: transparent; color: var(--ink-2); font: 600 var(--fs-s)/1 var(--sans); }
.rail .rail-b:hover { background: var(--hover); color: var(--accent); }
.rail .rail-at { font-size: 10.5px; color: var(--ink-3); padding: 6px 2px; }
.rail .rail-end.new { background: var(--accent); color: var(--accent-ink); }
dialog.outline { position: fixed; inset: 50% 56px auto auto; transform: translateY(-50%); margin: 0; padding: 0; width: min(32rem, calc(100vw - 80px)); max-height: 72vh; overflow: auto; border: 1px solid var(--line-2); border-radius: var(--r); background: var(--surface); color: var(--ink); box-shadow: var(--shadow); }
dialog.outline::backdrop { background: rgb(0 0 0 / .18); }
.outline-box { padding: 6px 6px 8px; }
.outline-box h2 { margin: 0; padding: 6px 10px 6px; font: 600 var(--fs-xs)/1.3 var(--sans); text-transform: uppercase; letter-spacing: .06em; color: var(--ink-3); }
.outline-box ol { list-style: none; margin: 0; padding: 0; }
.outline-box button { display: block; width: 100%; padding: 7px 10px; border: 0; border-radius: var(--r-s); background: transparent; color: var(--ink-2); font: var(--fs-s)/1.4 var(--sans); text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.outline-box button:hover, .outline-box button:focus { background: var(--hover); color: var(--ink); outline: none; }
.outline-box button[aria-current] { color: var(--accent); font-weight: 600; }
@media (max-width: 560px) { .rail { right: 4px; } dialog.outline { inset: auto 8px 8px 8px; transform: none; width: auto; } }
/* f / F: a label at the top-left of everything clickable; typed letters dim as they match. */
.key-hints { position: fixed; inset: 0; z-index: 2147483000; pointer-events: none; }
.key-hint { position: absolute; padding: 0 3px; border: 1px solid var(--hint-line); border-radius: 3px; background: var(--hint); color: var(--hint-ink); font: 700 11px/1.35 var(--mono); letter-spacing: .03em; text-transform: uppercase; white-space: nowrap; box-shadow: 0 1px 3px rgb(0 0 0 / .35); }
.key-hint-typed { opacity: .4; }
.key-flash { position: fixed; z-index: 2147483000; left: 50%; bottom: 20px; transform: translateX(-50%); padding: 7px 14px; border-radius: var(--r-s); background: var(--ink); color: var(--bg); font-size: var(--fs-s); box-shadow: var(--shadow); pointer-events: none; }
/* 5-second Undo toast for one-click verified writes (src/ui/app.js.ts holdWrite). */
.undo-bar { position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); z-index: 70; max-width: calc(100vw - 24px); display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 10px 14px; background: var(--surface); border: 1px solid var(--line-2); border-radius: var(--r); box-shadow: var(--shadow); color: var(--ink); font-size: var(--fs-s); overflow: hidden; }
.undo-msg { min-width: 0; overflow-wrap: anywhere; }
.undo-sec { font-family: var(--mono); font-variant-numeric: tabular-nums; }
.undo-btn, .undo-now { flex: none; }
.undo-prog { position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: var(--accent); transform-origin: left; animation: undo-drain 5s linear forwards; }
@keyframes undo-drain { from { transform: scaleX(1); } to { transform: scaleX(0); } }
@media (max-width: 900px) { body:has(.tabbar) .undo-bar { bottom: calc(68px + var(--sab)); } }
@media (prefers-reduced-motion: reduce) { :root:not([data-motion="always"]) .undo-prog { animation: none; } }
.grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 22px; }
.grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 22px; }

/* ── Page parts: inline PRs, AI lines, changelogs ───────────────────────── */
.repo-tag { font: 600 var(--fs-xs)/1.5 var(--sans); color: var(--ink-2); background: var(--surface-2); border: 1px solid var(--line); border-radius: 6px; padding: 0 .45rem; white-space: nowrap; }
details.thread.pr > summary .lead { min-width: 6.5rem; }
.ai { margin: 0 0 14px; font: 400 var(--fs-l)/1.5 var(--serif-text); color: var(--ink); }
.ai .spark { display: inline-block; font: 600 10.5px/1 var(--sans); letter-spacing: .1em; text-transform: uppercase; color: var(--accent); background: var(--accent-soft); padding: 5px 7px 4px; border-radius: 5px; margin-right: 10px; vertical-align: 3px; }
.ai.pending, .ai.failed { font: italic var(--fs-m)/1.5 var(--serif-text); color: var(--ink-3); }
.item .ai-clamp { color: var(--ink-2); -webkit-line-clamp: 1; font-style: italic; font-family: var(--serif-text); }
.area { display: inline-flex; gap: .35rem; margin-right: 1rem; white-space: nowrap; }
.description { border-top: 1px solid var(--line); margin-top: .75rem; padding-top: .5rem; max-width: 78ch; color: var(--ink-2); }
/* An agent's review of a PR, on its card: start one, running, the report (the agent's own text). */
.agent-review { border-top: 1px solid var(--line); margin-top: .75rem; padding-top: .6rem; }
.agent-review .buttons { margin-top: .4rem; }
.agent-review-h { margin: 0; color: var(--ink-2); font-size: var(--fs-s); }
.agent-review-h .spark { display: inline-block; font: 600 10.5px/1 var(--sans); letter-spacing: .1em; text-transform: uppercase; color: var(--accent); background: var(--accent-soft); padding: 5px 7px 4px; border-radius: 5px; margin-right: 6px; }
.agent-report { margin-top: .5rem; }
.agent-report > summary { cursor: pointer; color: var(--ink-2); font-size: var(--fs-s); }
.agent-report-body { max-width: 82ch; margin-top: .4rem; padding: .6rem .9rem; border-left: 3px solid var(--accent-line); background: var(--surface-2); border-radius: 0 var(--r-s) var(--r-s) 0; }
.draft-h { margin: 1rem 0 .3rem; font: 600 11px/1.2 var(--sans); letter-spacing: .08em; text-transform: uppercase; color: var(--ink-2); }
.draft-card { margin: .5rem 0; padding: .6rem .8rem; border: 1px solid var(--line); border-radius: var(--r-s); background: var(--surface-2); }
.draft-card textarea { width: 100%; margin-top: .35rem; }
.draft-card-h { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .4rem; }
.draft-where { font-size: var(--fs-s); color: var(--ink-2); overflow-wrap: anywhere; }
.draft-text { max-width: 82ch; margin-top: .35rem; }
.agent-prompt { margin: 0 0 .3rem; white-space: pre-wrap; font: 12.5px/1.5 var(--mono); background: var(--surface-2); padding: .5rem .7rem; border-radius: var(--r-s); max-width: 82ch; }
.md h3.md-h, .md h4.md-h, .md h5.md-h { font: 600 11px/1.2 var(--sans); letter-spacing: .1em; text-transform: uppercase; color: var(--ink-2); margin: 1rem 0 .4rem; }
.md p { margin: .35rem 0; overflow-wrap: anywhere; }
.md ul.md-list, .md ol.md-list { margin: .3rem 0; padding-left: 1.2rem; }
.md li { margin: 3px 0; } .md li.task { list-style: none; margin-left: -1.1rem; } .md li.task.done { color: var(--ink-3); }
.md .box { display: inline-block; width: 1rem; }
.md blockquote { margin: .4rem 0; padding-left: .75rem; border-left: 2px solid var(--line-2); color: var(--ink-3); }
.md table.data { margin: .5rem 0; }
.changelog { margin: 4px 0 6px; }
.changelog .ships { margin: 4px 0 12px; display: flex; flex-wrap: wrap; gap: .25rem .8rem; align-items: baseline; font: 400 15px var(--sans); color: var(--ink-3); }
.changelog .ships strong { font: 400 26px/1.25 var(--serif); color: var(--ink); width: 100%; }
h4.change-kind { font: 600 11px/1.2 var(--sans); letter-spacing: .1em; text-transform: uppercase; color: var(--ink-2); margin: 16px 0 6px; }
ul.changes { list-style: none; margin: 0; padding: 0; columns: 2 22rem; column-gap: 28px; }
ul.changes > li { break-inside: avoid; display: grid; grid-template-columns: 52px minmax(0, 1fr); gap: 2px 8px; padding: 7px 0; border-top: 1px solid var(--line); font-size: var(--fs-s); }
ul.changes > li > :nth-child(n+3) { grid-column: 2; }
ul.changes .num { font: 12px/1.5 var(--mono); color: var(--accent); text-decoration: none; }
details.fold-deps { margin-top: 14px; border-top: 1px solid var(--line); padding-top: 4px; }
details.fold-deps > summary { list-style: none; font: 600 11px/1.2 var(--sans); letter-spacing: .1em; text-transform: uppercase; color: var(--ink-2); padding: 8px 0; }
details.fold-deps > summary::-webkit-details-marker { display: none; }
details.fold-deps > summary::before { content: "+"; display: inline-block; width: 14px; color: var(--accent); }
details.fold-deps[open] > summary::before { content: "−"; }
.ref-key { font: 600 11px var(--sans); color: var(--accent); }

/* ── Page parts: talking to an agent ────────────────────────────────────── */
/* ── An agent session as a chat: my messages in bubbles at the right, the agent's as plain text ── */
ol.chat { list-style: none; margin: 0; padding: 4px 0 8px; display: flex; flex-direction: column; gap: 6px; }
.turn-row { display: flex; flex-direction: column; gap: 2px; max-width: 78ch; min-width: 0; }
.turn-row .who { font: 500 var(--fs-xs)/1.2 var(--sans); color: var(--ink-3); letter-spacing: .02em; }
.turn-row .bubble { overflow-wrap: anywhere; color: var(--ink); min-width: 0; }
.turn-row .bubble > .md > :first-child { margin-top: 0; } .turn-row .bubble > .md > :last-child { margin-bottom: 0; }
.turn-row.first { margin-top: 10px; }
.turn-row.user { align-self: flex-end; align-items: flex-end; max-width: min(64ch, 86%); margin-top: 14px; }
.turn-row.user .bubble { background: var(--accent-soft); border: 1px solid var(--accent-line); border-radius: 14px 14px 4px 14px; padding: 8px 13px; font-size: var(--fs-m); }
.turn-row.user .bubble pre { background: var(--surface); }
.turn-row.agent .bubble { font-size: var(--fs-m); }
.turn-row.live .who { color: var(--accent); display: flex; gap: 6px; align-items: center; }
.turn-row.tools { font-size: var(--fs-xs); color: var(--ink-3); }
.turn-row.tools summary { color: var(--ink-3); cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 78ch; }
.turn-row.tools summary code { color: var(--ink-2); }
.turn-row.ask, .turn-row.meta { margin-top: 10px; }
ul.calls { list-style: none; margin: 6px 0 0; padding: 0 0 0 14px; display: grid; gap: 4px; font-size: var(--fs-xs); color: var(--ink-3); border-left: 1px solid var(--line-2); }
ul.calls > li { overflow-wrap: anywhere; }
ul.calls > li.call-sub code { color: var(--accent); }
/* The agent's plan (#240): its to-do list, the step under way in accent, done ones struck through */
.todos-card { margin: 8px 0 0; padding: 8px 12px; border: 1px solid var(--line-2); border-radius: 8px; background: var(--surface); max-width: 78ch; }
.todos-card > .who { color: var(--ink-3); font-size: var(--fs-xs); margin: 0 0 4px; }
ul.todos { list-style: none; margin: 4px 0 0; padding: 0; display: grid; gap: 3px; font-size: var(--fs-s); color: var(--ink-2); }
ul.todos > li { position: relative; padding-left: 20px; overflow-wrap: anywhere; }
ul.todos > li::before { content: ""; position: absolute; left: 2px; top: 0.35em; width: 10px; height: 10px; border: 1.5px solid var(--control); border-radius: 3px; box-sizing: border-box; }
ul.todos > li.plan-done { color: var(--ink-3); text-decoration: line-through; }
ul.todos > li.plan-done::before { background: var(--ink-3); border-color: var(--ink-3); }
ul.todos > li.plan-pending { color: var(--ink-2); }
ul.todos > li.plan-active { color: var(--ink); font-weight: 600; }
ul.todos > li.plan-active::before { border-color: var(--accent); background: var(--accent-soft); }
/* The model's thinking (#240): folded, quiet, its own words as plain text */
details.thinking > summary { color: var(--ink-3); cursor: pointer; font-size: var(--fs-xs); }
.thinking-text { margin: 4px 0 0; padding-left: 14px; border-left: 1px solid var(--line-2); color: var(--ink-3); font-size: var(--fs-xs); white-space: pre-wrap; overflow-wrap: anywhere; max-width: 78ch; }
/* The reply box: one field that grows, a send button; mode and model folded into a line */
form.chatbox { margin: 14px 0 0; display: grid; gap: 6px; }
.chatbox-in { display: flex; align-items: flex-end; gap: 8px; padding: 6px 6px 6px 14px; border: 1px solid var(--control); border-radius: 14px; background: var(--surface); }
.chatbox-in:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
form.chatbox textarea { flex: 1; min-width: 0; border: 0; background: none; box-shadow: none; outline: none; resize: none; padding: 7px 0; margin: 0; max-height: 50vh; font: var(--fs-m)/1.5 var(--mono); color: var(--ink); field-sizing: content; min-height: 2.3em; }
form.chatbox button.send { flex: none; width: 36px; height: 36px; padding: 0; border-radius: 10px; display: grid; place-items: center; }
form.chatbox button.send svg { width: 18px; height: 18px; transform: rotate(-90deg); }
.chatbox-opts { display: flex; flex-wrap: wrap; gap: 4px 14px; align-items: baseline; font-size: var(--fs-xs); color: var(--ink-3); padding: 0 4px; }
.chat-opts > summary { cursor: pointer; color: var(--ink-2); }
.chat-opts[open] { flex-basis: 100%; }
.chat-opts .fields { margin-top: 6px; }
form.chatbox button.danger { flex: none; align-self: center; }
.turn-row.user.queued .bubble { background: var(--surface); border-style: dashed; color: var(--ink-2); }
form.inline { display: inline; margin: 0; }
button.link { background: none; border: 0; padding: 0; min-height: 0; font: inherit; color: var(--accent); cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
button.link:hover { color: var(--ink); }
.turn-row.live .bubble::after { content: ""; display: inline-block; width: .5em; height: 1.05em; background: var(--accent); margin-left: 2px; vertical-align: -.16em; animation: blink 1.05s steps(1) infinite; }
@keyframes blink { 50% { opacity: 0; } }

/* ── Small screens and motion ───────────────────────────────────────────── */
@media (max-width: 1180px) {
  .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .today-main { grid-template-columns: minmax(0, 1fr); }
  .feed { position: static; max-height: 34rem; }
  .glance { gap: 20px; } .glance dd { font-size: 24px; }
}
@media (max-width: 860px) {
  .grid, .today-cols, .grid-2, .grid-3 { grid-template-columns: minmax(0, 1fr); }
  .brief { grid-template-columns: 1fr; gap: 20px; }
  .brief > figure { grid-column: auto; grid-row: auto; }
  .brief .glance { grid-column: auto; }
  .brief h1 { font-size: 28px; } .page-head h1 { font-size: 22px; }
  ul.changes { columns: 1; }
  .row.has-quick > details > summary { padding-right: 30px; } .quick { position: static; margin: -4px 0 10px; }
}
@media (max-width: 600px) {
  .brief { gap: 10px; padding: 0; margin: 0 0 12px; }
  .eyebrow { margin: 0 0 4px; font-size: 11px; }
  .brief h1 { font-size: 24px; line-height: 1.15; margin: 0 0 4px; }
  .lede { font-size: var(--fs-s); line-height: 1.45; }
  .glance { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 16px; }
  .glance dd { font-size: 19px; }
  .glance dt { font-size: 10px; }
  .today-decide { margin-top: 12px; }
  .today-main, .today-priority, .today-cols, .today-col, .grid { gap: 12px; }
  .today-main, .today-priority, .grid { margin-top: 12px; }
  .card { padding: 12px 14px; }
  .quick-capture input, .quick-capture button { min-height: 38px; }
  .page-head { margin: 0 0 10px; gap: 8px; }
  .page-head h1 { font-size: 21px; }
  .toolbar { margin: -4px 0 12px; }
}
/* ── An agent's question (AskUserQuestion) with its choices, answerable on the session page ── */
.ask-card { border: 1px solid var(--accent-line); border-radius: var(--r); background: var(--accent-soft); padding: 12px 16px; display: grid; gap: 12px; }
.ask-q { border: 0; margin: 0; padding: 0; display: grid; gap: 6px; }
.ask-q legend { font-weight: 600; margin-bottom: 4px; padding: 0; }
.ask-h { display: inline-block; margin-right: 8px; padding: 0 7px; border-radius: 999px; background: var(--surface); border: 1px solid var(--line-2); font-size: var(--fs-xs); font-weight: 600; color: var(--ink-2); }
.ask-o { display: flex; gap: 8px; align-items: flex-start; padding: 6px 8px; border-radius: var(--r-s); background: var(--surface); }
.ask-o input[type="radio"], .ask-o input[type="checkbox"] { margin-top: 3px; }
.ask-o.other { align-items: center; } .ask-o.other input[type="text"] { flex: 1; }
.ask-d { display: block; color: var(--ink-2); font-size: var(--fs-s); }
/* Calls a turn was refused, allowed together */
.ask-card.perm { border-color: var(--warn); background: var(--warn-soft); }
.ask-card.perm .ask-o > span { min-width: 0; flex: 1; }
.ask-card.perm pre.output { margin: 4px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
/* What Dovre wrote for me (allowed calls, a copy started) as a quiet line on my side */
.turn-row.meta.mine { align-self: flex-end; max-width: min(64ch, 86%); }
.turn-row.meta code { overflow-wrap: anywhere; }

/* ── An MCP server asking for my OK (the relay): above everything, on every page ── */
.approval { display: flex; gap: 18px; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; margin: 14px 0 0; padding: 14px 18px; border: 1px solid var(--warn); border-radius: var(--r); background: var(--warn-soft); }
.approval-text { flex: 1 1 26rem; min-width: 0; }
.approval h2 { margin: 0 0 6px; font: 600 var(--fs-m)/1.3 var(--sans); color: var(--warn); }
.approval-q { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ink); }
.approval-do { display: flex; gap: 8px; align-items: flex-start; flex-wrap: wrap; }
.approval-do form { margin: 0; }
.approval-list { margin: 0; padding-left: 1.2em; color: var(--ink); overflow-wrap: anywhere; }

/* ── My list (/todo, and its card on Today) ── */
.todo-add { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 18px; }
.todo-add-more { flex-basis: 100%; }
.todo-add-more > summary { cursor: pointer; font-size: var(--fs-s); color: var(--ink-3); width: max-content; }
.todo-add-more[open] > summary { margin-bottom: 8px; }
.todo-add input { flex: 1; min-width: 0; }
.card .todo-add { margin: 12px 0 0; }
.todo-group { margin: 0 0 22px; }
.todo-group h2 { font: 600 var(--fs-s)/1.3 var(--sans); text-transform: uppercase; letter-spacing: .06em; color: var(--ink-3); margin: 0 0 6px; }
.todo-list, .todo-sub { list-style: none; margin: 0; padding: 0; }
.todo-item { display: flex; gap: 10px; align-items: flex-start; padding: 8px 0; border-top: 1px solid var(--line); }
.todo-sub .todo-item { border-top: 0; padding: 4px 0; }
.todo-sub { margin: 4px 0 2px; }
.todo-main { flex: 1; min-width: 0; }
.todo-title { margin: 0; overflow-wrap: anywhere; line-height: 1.4; }
.todo-item.done > .todo-main > .todo-title > span { color: var(--ink-3); text-decoration: line-through; }
.todo-item.waiting > .todo-main > .todo-title > span { color: var(--ink-2); }
.todo-tick-f { margin: 0; }
.todo-tick { width: 18px; height: 18px; min-height: 0; margin-top: 2px; padding: 0; border: 1.5px solid var(--control); border-radius: 5px; background: var(--surface); cursor: pointer; }
.todo-tick:hover, .todo-tick:focus-visible { border-color: var(--accent); }
.todo-tick.on { background: var(--ok); border-color: var(--ok); box-shadow: inset 0 0 0 3px var(--surface); }
.todo-count { font: 600 var(--fs-xs)/1 var(--sans); color: var(--ink-3); }
.todo-step { display: flex; gap: 6px; margin: 4px 0 0; max-width: 34rem; }
.todo-step input { flex: 1; min-width: 0; padding-top: 3px; padding-bottom: 3px; }
.todo-more { margin: 4px 0 0; }
.todo-more > summary { cursor: pointer; font-size: var(--fs-s); color: var(--ink-3); width: max-content; }
.todo-more[open] > summary { margin-bottom: 8px; }
.todo-notes { font-size: var(--fs-s); color: var(--ink-2); }
.todo-refs { font-size: var(--fs-s); margin: 4px 0 8px; }
.todo-form { max-width: 40rem; }
.todo-acts { display: flex; gap: 6px; flex-wrap: wrap; align-items: flex-start; margin: 8px 0 4px; }
.todo-acts form { margin: 0; }
.todo-older > summary { cursor: pointer; color: var(--ink-3); margin: 4px 0 8px; }
a.ref { font-family: var(--mono); font-size: .92em; }

/* Writing: three dots in a bubble. */
.typing { display: inline-flex; gap: 4px; padding: 9px 12px; border: 1px solid var(--accent-line); border-radius: var(--r); border-bottom-left-radius: 4px; background: var(--surface); }
.typing i { width: 6px; height: 6px; border-radius: 50%; background: var(--ink-3); animation: typing 1.2s infinite ease-in-out; }
.typing i:nth-child(2) { animation-delay: .15s; } .typing i:nth-child(3) { animation-delay: .3s; }
@keyframes typing { 0%, 60%, 100% { transform: none; opacity: .45; } 30% { transform: translateY(-3px); opacity: 1; } }
/* Something new below while I read further up (src/ui/app.js.ts): a pill to the latest. */
.new-pill { position: sticky; bottom: 8px; display: block; margin: 8px auto 0; padding: 5px 12px; border-radius: 999px; border: 1px solid var(--accent-line); background: var(--surface); color: var(--accent); font: 600 var(--fs-xs)/1.3 var(--sans); box-shadow: var(--shadow); z-index: 1; }
.new-pill[hidden] { display: none; }
.mylist { display: flex; margin: 0 0 .8rem; }
#end { display: block; scroll-margin-bottom: 140px; }
/* Docks: the packs' buttons at the bottom right of every page; open, a panel above one (a frame of its /…/dock page). */
.docks { position: fixed; right: 18px; bottom: 18px; z-index: 60; display: flex; align-items: flex-end; gap: 8px; pointer-events: none; }
.tdock { display: flex; flex-direction: column; align-items: flex-end; gap: 10px; pointer-events: none; }
.tdock > * { pointer-events: auto; }
.tdock-btn { display: inline-flex; align-items: center; padding: 8px 14px; border-radius: 999px; border: 1px solid var(--line-2); background: var(--surface); color: var(--ink); font: 600 var(--fs-s)/1.2 var(--sans); text-decoration: none; box-shadow: var(--shadow); }
.tdock-btn:hover, .tdock.open .tdock-btn { border-color: var(--accent); color: var(--accent); }
.tdock-btn b { margin-left: 8px; padding: 1px 7px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); font-size: var(--fs-xs); }
.tdock-btn b.hot { background: var(--warn-soft); color: var(--warn); }
/* Its size: the default, what I dragged its corner to (--dock-w/--dock-h), or wide (src/ui/app.js.ts). */
.tdock-panel { position: relative; width: min(var(--dock-w, 400px), calc(100vw - 36px)); height: min(var(--dock-h, 620px), calc(100vh - 96px)); border: 1px solid var(--line-2); border-radius: var(--r); overflow: hidden; background: var(--bg); box-shadow: var(--shadow), 0 18px 50px -20px rgb(0 0 0 / .35); }
.tdock-panel[hidden] { display: none; }
.tdock-panel iframe { display: block; width: 100%; height: 100%; border: 0; }
.tdock.wide .tdock-panel { width: min(760px, calc(100vw - 36px)); height: calc(100vh - 96px); }
.tdock-grip { position: absolute; top: 0; left: 0; z-index: 1; width: 18px; height: 18px; cursor: nwse-resize; touch-action: none; }
.tdock-grip::before { content: ""; position: absolute; top: 4px; left: 4px; width: 7px; height: 7px; border: solid var(--line-2); border-width: 2px 0 0 2px; border-top-left-radius: 3px; }
.tdock-grip:hover::before, .tdock.resizing .tdock-grip::before { border-color: var(--accent); }
.tdock.resizing iframe { pointer-events: none; }
body:has(.docks) .foot p { margin-bottom: 64px; }
@media (max-width: 560px) {
  .docks { right: 10px; bottom: 10px; }
  /* On the phone an open pane is a sheet over the whole page, tab bar too; its own header closes it.
     It fits what's visible, keyboard or not (interactive-widget=resizes-content in the viewport meta). */
  .tdock-panel { position: fixed; top: calc(8px + env(safe-area-inset-top)); left: 8px; right: 8px; bottom: calc(8px + var(--sab)); width: auto; height: auto; }
  .tdock-grip { display: none; }
  .docks:has(.tdock.open) .tdock-btn { display: none; }
  body:has(.tdock.open) { overflow: hidden; }
}
@media (max-width: 900px) {
  /* Typing on the phone: the keyboard takes the foot, so the tab bar and the dock buttons step aside.
     Only while the keyboard is up (app.js sets html.kb): a box focused on open, keyboard down, hides nothing. */
  html.kb :is(.tabbar, .docks) { display: none; }
}
/* A page inside the dock: a bar, a scrolling body, the box to write in at the bottom. */
.dock-page { height: 100vh; display: flex; flex-direction: column; background: var(--bg); font-size: var(--fs-s); }
.dock-h { flex: none; display: flex; align-items: center; gap: 6px; padding: 6px 8px 6px 12px; border-bottom: 1px solid var(--line); background: var(--surface); }
.dock-h h1 { flex: 1; min-width: 0; margin: 0; font: 600 var(--fs-m)/1.3 var(--sans); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dock-i { padding: 2px 9px; border-radius: var(--r-s); font-size: var(--fs-m); line-height: 1.4; color: var(--ink-2); text-decoration: none; }
.dock-i:hover { background: var(--hover); color: var(--ink); }
.dock-b { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 12px 12px; }
.dock-b #end { scroll-margin-bottom: 0; }

/* ── PR viewer (src/packs/core/prs/), diffs (src/pages/diffview.ts), code explorer (src/pages/code.ts) ── */
.pr-meta { display: inline-flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.add { color: var(--ok); } .del { color: var(--bad); }
.pr-comments { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; }
.pr-comment { border-left: 2px solid var(--line-2); padding: 2px 0 2px 12px; }
.pr-comment .description { border-top: 0; margin-top: 4px; padding-top: 0; }
.pr-who { font-size: var(--fs-s); color: var(--ink-2); display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.pr-thread { margin: 0 0 10px; border: 1px solid var(--line); border-radius: var(--r-s); background: var(--surface); }
.pr-thread > summary { cursor: pointer; padding: 6px 10px; font-size: var(--fs-s); color: var(--ink-2); }
.pr-thread > .pr-comments { padding: 4px 12px 10px; }
.pr-folded > summary { cursor: pointer; color: var(--ink-3); font-size: var(--fs-s); margin: 6px 0; }
.dfiles { display: grid; grid-template-columns: minmax(12rem, 17rem) minmax(0, 1fr); gap: 16px; align-items: start; }
.dfile-list { min-width: 0; }
.dfile-tree { position: sticky; top: 8px; max-height: calc(100vh - 16px); overflow: auto; font-size: var(--fs-s); padding: 6px 4px; border: 1px solid var(--line); border-radius: var(--r-s); background: var(--surface); }
.dfile-tree ul { list-style: none; margin: 0; padding: 0 0 0 10px; }
.dfile-tree > ul { padding-left: 0; }
.dt-dir { margin-top: 2px; }
.dt-folder { display: block; padding: 2px 4px; color: var(--ink-3); overflow-wrap: anywhere; }
.dfile-tree a { display: flex; justify-content: space-between; gap: 6px; padding: 1px 4px; border-radius: var(--r-s); color: var(--ink); text-decoration: none; }
.dfile-tree a:hover { background: var(--hover); }
.dfile-tree a[aria-current] { background: var(--accent-soft); }
.dt-name { min-width: 0; overflow-wrap: anywhere; }
.dt-n { flex: none; white-space: nowrap; }
.dfile-tree a.seen .dt-name { color: var(--ink-3); }
.dfile-tree a.seen .dt-name::before { content: "✓ "; }
@media (max-width: 60rem) {
  .dfiles { grid-template-columns: minmax(0, 1fr); }
  .dfile-tree { position: static; max-height: 16rem; }
}
.dfile { border: 1px solid var(--line); border-radius: var(--r-s); margin: 0 0 12px; background: var(--surface); }
.dfile > summary { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; align-items: center; padding: 8px 12px; cursor: pointer; position: sticky; top: 0; z-index: 1; background: var(--surface-2); border-radius: var(--r-s); }
.dfile-name { display: inline-flex; gap: 6px; align-items: center; min-width: 0; overflow-wrap: anywhere; }
.dfile-meta { display: inline-flex; gap: 10px; align-items: center; font-size: var(--fs-s); }
.viewed-label { display: inline-flex; gap: 4px; align-items: center; color: var(--ink-2); cursor: pointer; }
.viewed { margin: 0; }
.dfile-why { margin: 8px 12px; }
.dfile-threads { padding: 8px 12px 0; }
.diff-wrap { overflow-x: auto; }
.diff, .code-view { border-collapse: collapse; width: 100%; font: 12.5px/1.5 var(--mono); }
.diff td, .code-view td { padding: 0 8px; vertical-align: top; }
.diff .ln, .code-view .ln { width: 1%; min-width: 3.5em; text-align: right; color: var(--ink-3); user-select: none; white-space: nowrap; border-right: 1px solid var(--line); }
.code-view .ln a { color: inherit; text-decoration: none; }
.diff .code, .code-view .code { white-space: pre; }
.diff code, .code-view code { font: inherit; background: none; padding: 0; }
.d-sign { display: inline-block; width: 1.2em; color: var(--ink-3); user-select: none; }
.d-add { background: var(--ok-soft); } .d-del { background: var(--bad-soft); } .d-ctx { background: transparent; }
.d-add .d-w { background: color-mix(in srgb, var(--ok) 26%, transparent); color: inherit; border-radius: 2px; }
.d-del .d-w { background: color-mix(in srgb, var(--bad) 26%, transparent); color: inherit; border-radius: 2px; }
.diff.split .code { width: 50%; }
.diff.split td.code + td.ln { border-left: 1px solid var(--line); }
.d-empty { background: var(--surface-2); }
form.compare textarea { font-family: var(--mono); font-size: var(--fs-s); }
.d-hunk td { background: var(--accent-soft); color: var(--ink-2); padding-top: 2px; padding-bottom: 2px; }
.d-note td { font-style: italic; }
.d-threads td { padding: 8px 12px; background: var(--surface-2); white-space: normal; font-family: var(--sans); font-size: var(--fs-s); }
.d-drafts td { padding: 4px 12px 8px; white-space: normal; font-family: var(--sans); font-size: var(--fs-s); }
.d-drafts .draft-card { border-color: var(--accent, var(--line)); background: var(--surface); }
.d-c { display: inline-block; width: 1.3em; margin-left: -.3em; text-align: center; color: var(--accent); font-weight: 700; text-decoration: none; border-radius: 4px; opacity: 0; user-select: none; }
tr:hover > .code > .d-c, .d-c:focus-visible, .d-c.picked { opacity: 1; background: var(--accent-soft); }
.d-picked td { box-shadow: inset 3px 0 0 var(--accent); }
.d-form td { padding: 4px 12px 8px; white-space: normal; font-family: var(--sans); font-size: var(--fs-s); }
.d-form .draft-card { border-color: var(--accent, var(--line)); background: var(--surface); }
.review-bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px 12px; margin: 0 0 12px; padding: 8px 12px; border: 1px solid var(--accent-line, var(--line)); border-radius: var(--r-s); background: var(--accent-soft); font-size: var(--fs-s); }
.thread-acts { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px 12px; padding: 4px 12px 10px; }
.thread-acts .buttons { margin: 0; }
.thread-reply { flex: 1 1 24rem; }
.thread-reply > summary { cursor: pointer; color: var(--ink-2); font-size: var(--fs-s); }
.thread-reply textarea { width: 100%; margin: 6px 0; }
.review-bar .buttons { display: inline-flex; gap: 8px; flex-wrap: wrap; align-items: center; margin: 0; }
@media (hover: none) { .d-c { opacity: .55; } }
.code-view tr:target td { background: var(--warn-soft); }
.code-bar { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; margin: 0 0 10px; }
.code-bar form { display: flex; gap: 6px; align-items: center; margin: 0; }
.code-ref input[type="text"] { width: 14rem; } .code-search input[type="search"] { min-width: 16rem; }
.code-crumbs { margin: 0 0 10px; font-size: var(--fs-s); color: var(--ink-3); overflow-wrap: anywhere; }

/* ── Terminals: a dark pane in either theme, as tall as the window allows ── */
:root { --term-bg: #0e1922; --term-ink: #e6ecf0; --term-sel: #2d4a60; }
.term-wrap { margin: 12px 0 8px; padding: 10px 12px; border-radius: var(--r); background: var(--term-bg); border: 1px solid var(--line-2); }
.term { height: calc(100vh - 290px); min-height: 320px; }
.term .xterm { height: 100%; }
.term-new .fields { align-items: flex-end; }
.resume-here { display: inline-block; margin: 0 0 0 8px; vertical-align: middle; }

/* ── Going somewhere: a bar along the top edge, a pressed button that's working, pages that cross-fade ── */
html.going::before { content: ""; position: fixed; z-index: 100; inset: 0 0 auto 0; height: 2px; background: linear-gradient(90deg, transparent, var(--accent), transparent) no-repeat; background-size: 35% 100%; animation: going 1.1s ease-in-out infinite; pointer-events: none; }
@keyframes going { from { background-position: -40% 0; } to { background-position: 140% 0; } }
html.going, html.going a, html.going button { cursor: progress; }
button.busy { opacity: .8; }
button.busy::after { content: ""; display: inline-block; width: .75em; height: .75em; margin-left: .5em; vertical-align: -1px; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: spin .7s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.live-dot.sync { background: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); animation: breathe 1.2s ease-in-out infinite; }
.pending { display: grid; justify-items: center; gap: 4px; text-align: center; padding: 16vh 16px; }
.pending h1 { font: 400 var(--fs-xl)/1.2 var(--serif); margin: 14px 0 0; }
.pending p { margin: 0; max-width: 34rem; }
.spinner { width: 26px; height: 26px; border: 2px solid var(--line-2); border-top-color: var(--accent); border-radius: 50%; animation: spin .8s linear infinite; }
@view-transition { navigation: auto; }
.side { view-transition-name: side; } .foot { view-transition-name: foot; }
::view-transition-old(root), ::view-transition-new(root) { animation-duration: 150ms; }
/* ── Stats and charts (src/pages/stats.ts, src/ui/chart.ts) ── */
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 14px; margin: 0 0 22px; }
.kpi { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r); padding: 14px 16px 10px; display: grid; gap: 2px; align-content: start; }
.kpi-l { margin: 0; font-size: var(--fs-xs); color: var(--ink-3); }
.kpi-v { margin: 0; font: 600 30px/1.15 var(--sans); color: var(--ink); }
.kpi-n { margin: 0; font-size: var(--fs-xs); color: var(--ink-2); }
.stats-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 22px; align-items: start; }
.stats-grid > .panel { margin: 0; }
.stats-grid > .panel:last-child:nth-child(odd) { grid-column: 1 / -1; }
.viz { margin: 0; display: grid; gap: 8px; min-width: 0; }
.viz svg { width: 100%; height: auto; display: block; overflow: visible; }
.vgrid line { stroke: var(--line); stroke-width: 1; }
.vbase { stroke: var(--line-2); stroke-width: 1; }
.vticks text, .vxl text { fill: var(--ink-3); font: 11px var(--mono); font-variant-numeric: tabular-nums; }
.vdl { fill: var(--ink-2); font: 600 11.5px var(--mono); }
.vb.c1, .vd.c1 { fill: var(--c1); } .vb.c2, .vd.c2 { fill: var(--c2); } .vb.warn { fill: var(--warn); }
.vl { fill: none; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; } .vl.c1 { stroke: var(--c1); } .vl.c2 { stroke: var(--c2); }
.vd { stroke: var(--surface); stroke-width: 2; }
.vh { fill: transparent; }
.vt { outline: none; }
.vt:hover .vh, .vt:focus-visible .vh { fill: var(--hover); fill-opacity: .55; }
.vt:hover .vb, .vt:focus-visible .vb { filter: brightness(1.15); }
.vt.part .vb { fill-opacity: .5; }
.vx { stroke: var(--ink-3); stroke-width: 1; opacity: 0; }
.vt:hover .vx, .vt:focus-visible .vx { opacity: .7; }
.vlegend { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: var(--fs-xs); color: var(--ink-2); }
.vlegend li { display: flex; align-items: center; gap: 6px; }
.vkey { display: inline-block; flex: none; }
.vkey.rect { width: 10px; height: 10px; border-radius: 2px; } .vkey.line { width: 14px; height: 2px; border-radius: 1px; }
.vkey.c1 { background: var(--c1); } .vkey.c2 { background: var(--c2); }
.vtable > summary { font-size: var(--fs-xs); color: var(--ink-3); cursor: pointer; width: max-content; }
.vtable .sheet { margin-top: 6px; max-height: 320px; }
.vspark { width: 96px; height: 26px; margin-top: 4px; }
.vspark path { fill: none; stroke: var(--ink-3); stroke-width: 1.5; stroke-linejoin: round; }
.vhbars { list-style: none; margin: 0; padding: 0; display: grid; gap: 7px; }
.vhbars li { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(60px, 1fr) minmax(70px, auto); gap: 12px; align-items: center; font-size: var(--fs-s); }
.hb-l { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hb-b { width: 100%; height: 10px; display: block; }
.hb-v { font-variant-numeric: tabular-nums; color: var(--ink-2); white-space: nowrap; text-align: right; }
.vtip { position: fixed; z-index: 60; pointer-events: none; display: grid; gap: 1px; background: var(--surface); border: 1px solid var(--line-2); border-radius: 8px; padding: 6px 10px; font-size: var(--fs-xs); color: var(--ink-3); box-shadow: var(--shadow); max-width: 320px; }
.vtip[hidden] { display: none; }
.vtip strong { color: var(--ink); font-size: var(--fs-s); font-weight: 600; }
@media (max-width: 1000px) { .stats-grid { grid-template-columns: minmax(0, 1fr); } }
@media (forced-colors: active) { .vb, .vd { fill: CanvasText; } .vl { stroke: CanvasText; } .vkey { background: CanvasText; } }
/* Less motion when the system asks, unless Settings → Look says Always (data-motion="always"). */
@media (prefers-reduced-motion: reduce) {
  :root:not([data-motion="always"]) .fresh, :root:not([data-motion="always"]) .leaving, :root:not([data-motion="always"]) .bump, :root:not([data-motion="always"]) .settled > .bubble, :root:not([data-motion="always"]) .breathe, :root:not([data-motion="always"]) .turn-row.live .bubble::after, :root:not([data-motion="always"]) .live-dot.sync, :root:not([data-motion="always"]) .spinner, :root:not([data-motion="always"]) .typing i, :root:not([data-motion="always"]) button.busy::after { animation: none; } :root:not([data-motion="always"]) .chev { transition: none; }
  :root:not([data-motion="always"]).going::before { animation: none; background: var(--accent); }
  /* The page swap happens at once (the pseudo-elements hang off <html>, so this can follow the setting). */
  :root:not([data-motion="always"])::view-transition-group(*), :root:not([data-motion="always"])::view-transition-old(*), :root:not([data-motion="always"])::view-transition-new(*) { animation: none; }
}
` + CHARTS_CSS + FIELDS_CSS + SPLASH_CSS + CLIMB_CSS;

/** A short content hash, so the stylesheet's URL changes when it does and can be cached for good. */
export function hashOf(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

export const STYLE_PATH = `/assets/app.${hashOf(STYLE)}.css`;

/** Only the isolated canary serves these rules. Keep the production stylesheet hash stable. */
export const CANARY_STYLE = String.raw`
* { box-sizing: border-box; }
body { margin: 0; color-scheme: light dark; --sans: system-ui, sans-serif; font: 15px/1.5 var(--sans); }
body > svg:first-child { display: none; }
.cx :where(h1,h2,h3) { margin: 0; }
.cx button { cursor: pointer; }
.cx a { color: inherit; }
.cx {
  /* Semantic tokens: Warm Editorial (default) */
  --cx-bg: light-dark(#fcfbf7,#1f221f);
  --cx-surface: light-dark(#f1efe7,#272b27);
  --cx-raised: light-dark(#ffffff,#2f342f);
  --cx-ink: light-dark(#272e2d,#f3efe6);
  --cx-muted: light-dark(#596059,#b3bab4);
  --cx-accent: light-dark(#1f6153,#8fd4c2);
  --cx-accent-ink: light-dark(#fcfbf7,#112420);
  --cx-accent-wash: light-dark(#e1eee7,#294039);
  --cx-edge: light-dark(#dcdad0,#414640);
  --cx-ok: light-dark(#1d6546,#7fd8ab);
  --cx-warn: light-dark(#824f0b,#f2be6b);
  --cx-bad: light-dark(#a12d28,#ff9d94);
  --cx-sans: system-ui, -apple-system, sans-serif;
  --cx-serif: Sitka, Georgia, serif;
  --cx-mono: ui-monospace, "SFMono-Regular", Consolas, monospace;
  --cx-display: var(--cx-serif);
  --cx-pad: clamp(20px,3.5vw,56px);
  --cx-gap: 24px;
  --cx-row-py: 16px;
  --cx-radius: 12px;
  --cx-radius-sm: 8px;
  --cx-shadow: 0 14px 48px #0003;
  /* Legacy aliases */
  --paper: var(--cx-bg);
  --side: var(--cx-surface);
  --sea: var(--cx-accent);
  --wash: var(--cx-accent-wash);
  --mut: var(--cx-muted);
  --edge: var(--cx-edge);
  color: var(--cx-ink);
  background: var(--cx-bg);
  font-family: var(--cx-sans);
  min-height: 100dvh;
  overflow-x: clip;
  overflow-wrap: anywhere;
}
.cx[data-skin="workbench"] {
  /* Semantic tokens: Slate Workbench (compact preset) */
  --cx-bg: light-dark(#f6f8fa,#0f1419);
  --cx-surface: light-dark(#eef2f6,#161c24);
  --cx-raised: light-dark(#ffffff,#1d2530);
  --cx-ink: light-dark(#1f2937,#e6ecf2);
  --cx-muted: light-dark(#526071,#9fb0c2);
  --cx-accent: light-dark(#1d568f,#7cc4fa);
  --cx-accent-ink: light-dark(#f8fafc,#0c1a28);
  --cx-accent-wash: light-dark(#dfebf7,#1b3146);
  --cx-edge: light-dark(#d0d8e2,#2c3746);
  --cx-ok: light-dark(#16653e,#6ed7a0);
  --cx-warn: light-dark(#8a4f0a,#f2be6b);
  --cx-bad: light-dark(#a5282c,#ff9b96);
  --cx-display: var(--cx-sans);
  --cx-pad: clamp(14px,2.5vw,36px);
  --cx-gap: 16px;
  --cx-row-py: 11px;
  --cx-radius: 8px;
  --cx-radius-sm: 6px;
}
.cx a { display: flex; align-items: center; gap: 10px; padding: 10px 12px; text-decoration: none; border-radius: var(--cx-radius-sm); min-height: 44px; }
.cx a:hover, .cx a[aria-current] { background: var(--cx-accent-wash); color: var(--cx-accent); }
.cx svg { width: 19px; height: 19px; flex: none; color: var(--cx-accent); }
.cx header, .cx header strong, .cx header nav, .cx form { display: flex; align-items: center; gap: 10px; }
.cx header { border-bottom: 1px solid var(--cx-edge); padding: 8px 24px; }
.cx header strong { font: 600 24px var(--cx-display); letter-spacing: -.8px; }
.cx[data-skin="workbench"] header strong { font-size: 20px; letter-spacing: -.4px; }
.cx header strong svg { width: 28px; height: 28px; }
.cx header nav { margin-left: auto; gap: 2px; font-size: 14px; }
.cx small { display: block; color: var(--cx-muted); font: 400 13px/1.55 var(--cx-sans); }
.cx-frame { display: grid; grid-template-columns: clamp(188px,15vw,260px) minmax(0,1fr); min-height: calc(100dvh - 61px); }
.cx aside { padding: 20px 12px; background: var(--cx-surface); border-right: 1px solid var(--cx-edge); font-size: 14px; }
.cx aside small, .cx-hero small { font: 12px var(--cx-mono); text-transform: uppercase; letter-spacing: 1.4px; }
.cx aside small { margin: 32px 12px 12px; }
.cx aside [aria-current] { background: var(--cx-bg); font-weight: 600; }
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
.cx-rex { margin: 18px 0; padding: 16px; background: var(--cx-surface); border-radius: var(--cx-radius); }
.cx-rex form { flex-wrap: wrap; align-items: baseline; gap: 12px; }
.cx .cx-rex label { border: 0; padding: 0; color: var(--cx-muted); font: 14px var(--cx-sans); }
.cx-rex select, .cx-rex summary, .cx .cx-rex button { min-height: 44px; padding: 10px 14px; border: 1px solid var(--cx-edge); border-radius: var(--cx-radius-sm); color: inherit; background: var(--cx-raised); font: 500 16px/1.4 var(--cx-sans); cursor: pointer; }
.cx-rex select { margin-left: 5px; }
.cx .cx-rex summary, .cx .cx-rex button { background: var(--cx-accent); color: var(--cx-accent-ink); border-color: var(--cx-accent); }
.cx-rex details { max-width: 52ch; min-width: 0; }
.cx-rex details[open] summary { background: transparent; color: var(--cx-accent); border-color: var(--cx-edge); }
.cx .cx-rex p { display: block; font: 15px/1.5 var(--cx-sans); color: inherit; margin: 0 0 12px; }
.cx-rex .confirm-body { margin-top: 12px; }
.cx-term .cx-rex { background: var(--cx-accent-wash); }
.cx-timeline { max-width: 92ch; }
.cx-timeline section h2 { font: 500 14px var(--cx-mono); color: var(--cx-muted); border: 0; padding: 0 0 8px; }
.cx-timeline .cx-rows { position: relative; }
.cx-timeline .cx-rows::before { content: ""; position: absolute; left: 18px; inset-block: 28px; width: 2px; background: var(--cx-edge); }
.cx-timeline .cx-rows a { position: relative; padding: 12px 8px 12px 0; border: 0; border-radius: var(--cx-radius-sm); }
.cx-timeline .cx-rows svg { border-radius: 50%; border: 1px solid var(--cx-edge); background: var(--cx-bg); }
.cx-timeline small { font-family: var(--cx-mono); }

/* Composable block primitives for #644 */
.cx-section { margin: 20px 0 28px; min-width: 0; }
.cx-metrics { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(180px,100%),1fr)); gap: min(var(--cx-gap),16px); margin: 16px 0; }
.cx-metric { background: var(--cx-surface); border: 1px solid var(--cx-edge); border-radius: var(--cx-radius); padding: 14px 16px; min-width: 0; }
.cx-metric small { font: 500 12px var(--cx-mono); text-transform: uppercase; letter-spacing: .8px; color: var(--cx-muted); }
.cx-metric strong { display: block; margin-top: 6px; font: 600 clamp(22px,2.2vw,30px)/1.15 var(--cx-display); font-variant-numeric: tabular-nums; }
.cx-bar { margin: 16px 0; }
.cx-bar-track { display: flex; gap: 2px; width: 100%; height: 12px; border-radius: 999px; overflow: hidden; background: var(--cx-surface); border: 1px solid var(--cx-edge); }
.cx-bar-seg { min-width: 4px; height: 100%; background: var(--cx-muted); }
.cx-bar-seg.cx-tone-ok { background: var(--cx-ok); }
.cx-bar-seg.cx-tone-warn { background: var(--cx-warn); }
.cx-bar-seg.cx-tone-bad { background: var(--cx-bad); }
.cx-bar-seg.cx-tone-accent { background: var(--cx-accent); }
.cx-bar-legend { display: flex; flex-wrap: wrap; gap: 8px 16px; margin-top: 8px; font-size: 13px; color: var(--cx-muted); }
.cx-table-wrap { width: 100%; max-width: 100%; overflow-x: auto; border: 1px solid var(--cx-edge); border-radius: var(--cx-radius); background: var(--cx-raised); margin: 16px 0; }
.cx-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.cx-table th, .cx-table td { padding: var(--cx-row-py) 14px; text-align: left; border-bottom: 1px solid var(--cx-edge); vertical-align: top; }
.cx-table thead th { font: 500 12px var(--cx-mono); text-transform: uppercase; letter-spacing: .7px; color: var(--cx-muted); background: var(--cx-surface); }
.cx-table tbody tr:last-child td { border-bottom: 0; }
.cx-table .cx-num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.cx-props { display: grid; grid-template-columns: minmax(110px,max-content) minmax(0,1fr); gap: 8px 18px; margin: 16px 0; padding: 14px 16px; background: var(--cx-surface); border: 1px solid var(--cx-edge); border-radius: var(--cx-radius); }
.cx-props dt { color: var(--cx-muted); font: 500 12px var(--cx-mono); text-transform: uppercase; letter-spacing: .6px; }
.cx-props dd { margin: 0; min-width: 0; color: var(--cx-ink); }
.cx-columns { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(240px,100%),1fr)); gap: min(var(--cx-gap),18px); margin: 16px 0; }
.cx-col-group { background: var(--cx-surface); border: 1px solid var(--cx-edge); border-radius: var(--cx-radius); padding: 14px; min-width: 0; }
.cx-card { background: var(--cx-raised); border: 1px solid var(--cx-edge); border-radius: var(--cx-radius-sm); padding: 12px 14px; margin-top: 10px; min-width: 0; }
.cx-meta { display: flex; flex-wrap: wrap; gap: 6px 10px; margin-top: 8px; font: 400 12px var(--cx-mono); color: var(--cx-muted); }
.cx-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 16px 0; }
.cx-badge { display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--cx-edge); background: var(--cx-surface); color: var(--cx-ink); font: 500 12px/1.4 var(--cx-mono); white-space: nowrap; }
.cx-empty { padding: 20px 16px; border: 1px dashed var(--cx-edge); border-radius: var(--cx-radius); color: var(--cx-muted); font-size: 14px; background: var(--cx-surface); }
.cx-tone-ok { color: var(--cx-ok); }
.cx-tone-warn { color: var(--cx-warn); }
.cx-tone-bad { color: var(--cx-bad); }
.cx-tone-accent { color: var(--cx-accent); }
.cx-badge.cx-tone-ok { border-color: var(--cx-ok); }
.cx-badge.cx-tone-warn { border-color: var(--cx-warn); }
.cx-badge.cx-tone-bad { border-color: var(--cx-bad); }
.cx-badge.cx-tone-accent { border-color: var(--cx-accent); }

/* Terminal palette placed after skins so dark terminal contrast always applies */
.cx[data-terminal="true"] {
  --cx-bg: #101b20;
  --cx-surface: #15242a;
  --cx-raised: #1a2c33;
  --cx-ink: #e6efee;
  --cx-muted: #a3babd;
  --cx-accent: #91dcc3;
  --cx-accent-ink: #0e1f1c;
  --cx-accent-wash: #1c3439;
  --cx-edge: #2c4148;
  --cx-ok: #7fd8ab;
  --cx-warn: #ffcb9b;
  --cx-bad: #ff9d94;
  --paper: var(--cx-bg);
  --side: var(--cx-surface);
  --sea: var(--cx-accent);
  --wash: var(--cx-accent-wash);
  --mut: var(--cx-muted);
  --edge: var(--cx-edge);
  color: var(--cx-ink);
  background: var(--cx-bg);
  display: grid;
  grid-template-rows: auto minmax(0,1fr);
  height: 100dvh;
}
.cx .cx-term { display: grid; grid-template-rows: minmax(0,1fr) auto; min-height: 0; max-width: none; padding: 0 clamp(12px,4vw,72px);
  font: 14px/1.52 var(--cx-mono); }
#cx-log { min-height: 0; overflow-y: auto; scrollbar-color: var(--cx-edge) transparent; }
.cx-output { padding: 22px 0; border-bottom: 1px dashed var(--cx-edge); }
.cx-output:last-child { border: 0; }
.cx-echo { color: var(--cx-accent); margin-bottom: 12px; }
.cx-echo span, .cx-prompt label { color: var(--cx-accent); font-weight: bold; }
.cx-output h1 { display: inline; font: 600 16px/1.5 var(--cx-mono); letter-spacing: 0; }
.cx-output p { display: inline; margin-left: 14px; }
.cx-term :is(p,small) { font: inherit; color: var(--cx-muted); }
.cx-output section { margin: 16px 0 0; }
.cx-output section h2 { color: var(--cx-accent); font: 500 12px/1.7 var(--cx-mono); text-transform: uppercase; letter-spacing: 1.2px; padding: 0; border: 0; }
.cx-term .cx-line { display: grid; grid-template-columns: 3ch minmax(0,1fr); gap: 10px; padding: 4px 6px 4px 0; min-height: 0; border-radius: 4px; }
.cx-line b { color: var(--cx-accent); text-align: right; font-weight: 400; }
.cx-line > span { grid-column: 2; display: grid; grid-template-columns: minmax(0,1.2fr) minmax(0,1fr); gap: 16px; }
.cx-output:not(:last-child) .cx-line b { visibility: hidden; }
.cx-term .cx-step { margin: 0 0 10px; padding: 0; }
.cx-term .cx-step a { padding: 6px 0; }
.cx-prompt { position: relative; border-top: 1px solid var(--cx-edge); padding: 10px 0 max(12px,env(safe-area-inset-bottom)); }
.cx-prompt form { background: var(--cx-accent-wash); border-radius: var(--cx-radius-sm); padding: 4px 8px 4px 14px; }
.cx-prompt form:focus-within { box-shadow: inset 0 0 0 1px var(--cx-accent); }
.cx-prompt input { font: inherit; font-size: 16px; color: inherit; background: transparent; min-width: 0; flex: 1; padding: 8px 0; border: 0; caret-color: var(--cx-accent); }
.cx-prompt input:focus-visible { outline: none; }
.cx-prompt input::placeholder { color: var(--cx-muted); }
.cx-prompt nav { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
.cx-prompt nav small { margin-left: auto; font-size: 12px; }
.cx-prompt nav a, .cx-prompt button { padding: 6px 10px; min-height: 34px; border-radius: 6px; font: 13px var(--cx-mono); background: none; color: var(--cx-accent); border: 0; }
.cx-prompt button { color: var(--cx-accent-ink); background: var(--cx-accent); }
#cx-message:not(:empty) { padding: 6px 0 12px; color: var(--cx-warn); }
#cx-complete { position: absolute; bottom: 100%; width: min(100%, 640px); max-height: 36dvh; overflow-y: auto; background: var(--cx-raised); border: 1px solid var(--cx-edge); border-radius: var(--cx-radius-sm); box-shadow: 0 8px 24px #0004; }
#cx-complete div { padding: 8px 14px; cursor: pointer; }
#cx-complete [aria-selected=true], #cx-complete div:hover { color: var(--cx-accent); background: var(--cx-accent-wash); }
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
  .cx-props { grid-template-columns: 1fr; gap: 4px; }
}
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
.cx-jumps { display: flex; flex-wrap: wrap; gap: 12px 18px; font-size: 14px; }
#cx-prefix { position: fixed; z-index: 1; bottom: 20px; left: 50%; transform: translateX(-50%); width: max-content; max-width: 94vw; padding: 16px; }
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
.cx .cx-step { display: flex; align-items: center; gap: 10px; margin: 16px 0; border-bottom: 1px solid var(--cx-edge); padding-bottom: 12px; }
.cx-step [data-return] { margin-right: auto; font-weight: 550; color: var(--cx-accent); }
.cx-step small { white-space: nowrap; }
.cx-step [aria-disabled] { color: var(--cx-muted); padding: 10px 12px; }
.cx-inspect { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr); gap: var(--cx-gap); align-items: start; }
.cx-inspect .cx-rows a[aria-current] { background: var(--cx-accent-wash); color: var(--cx-accent); box-shadow: inset 3px 0 var(--cx-accent); padding-left: 14px; }
.cx-inspect .cx-board { grid-template-columns: 1fr; }
.cx-inspect .cx-board section { padding: 12px; }
.cx-inspect .cx-board a { padding: 12px; }
.cx-inspect article { position: sticky; top: 16px; padding: clamp(16px, 3vw, 44px); border: 1px solid var(--cx-edge); border-radius: var(--cx-radius); background: var(--cx-raised); min-width: 0; }
.cx-inspect article h1 { font-size: clamp(28px, 3vw, 40px); margin: 16px 0 8px; }
.cx-inspect article p + p { border-top: 1px solid var(--cx-edge); margin: 24px 0 10px; padding-top: 24px; color: inherit; font-size: 17px; }
.cx-inspect article a { margin-top: 24px; padding-left: 0; color: var(--cx-accent); }
.cx-rows a:target { scroll-margin: 20vh; background: var(--cx-accent-wash); }
@media(min-width: 1440px) {
  .cx-inspect:has(.cx-board) { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
  .cx-inspect .cx-board { grid-template-columns: repeat(3,minmax(0,1fr)); align-items: start; }
  .cx-inspect .cx-board svg { display: none; }
}
@media(max-width: 760px) {
  .cx-inspect { display: block; }
  .cx-inspect > :first-child { display: none; }
  .cx-inspect article { position: static; }
  .cx .cx-step { flex-wrap: wrap; gap: 4px; margin-top: 8px; font-size: 14px; }
  .cx-step [data-return] { flex-basis: 100%; }
  .cx-step small { margin: 0 auto; }
}
.cx-tabs, .cx .cx-open-term, .cx-switch-title, #cx-jump button span:last-child { display: none; }
@media(max-width: 760px) {
  .cx { --tab-height: calc(70px + env(safe-area-inset-bottom)); }
  .cx header { padding: calc(4px + env(safe-area-inset-top)) 16px 4px; border: 0; }
  .cx header strong { font-size: 22px; gap: 6px; }
  .cx header strong svg { display: block; width: 25px; }
  .cx header nav, .cx header small, #cx-shortcuts, .cx-frame aside, .cx-prompt nav { display: none; }
  #cx-find { border: 0; justify-content: center; min-width: 44px; }
  .cx-frame { min-height: 0; padding-bottom: var(--tab-height); }
  .cx-hero { padding: 12px 0 14px; }
  .cx-hero > small { font-size: 11px; }
  .cx-hero a { min-height: 44px; }
  .cx-hero h1 { font-size: 36px; }
  .cx-hero .cx-ridge { width: 46%; top: 0; right: -5%; }
  .cx section { margin: 12px 0 22px; }
  .cx section h2 { font-size: 23px; padding-bottom: 10px; }
  .cx-rows > :is(div,a) { padding: 14px 0; gap: 12px; }
  .cx-rows a::after, .cx-pack-links a::after { content: "›"; margin-left: auto; font: 21px system-ui; color: var(--cx-muted); }
  .cx-rows svg, .cx-pack-links svg { width: 36px; height: 36px; padding: 8px; border-radius: var(--cx-radius-sm); background: var(--cx-accent-wash); }
  .cx-split, .cx-directory { display: block; }
  .cx-directory[data-selected="false"] article, .cx-directory[data-selected="true"] > .cx-rows { display: none; }
  .cx-directory article > a:first-child { display: flex; margin-bottom: 8px; }
  .cx-board { grid-template-columns: 1fr; gap: 12px; }
  .cx-board section { margin: 0; }
  .cx-tabs {
    display: grid; grid-template-columns: repeat(5, minmax(0,1fr)); position: fixed; bottom: 0; inset-inline: 0; z-index: 2;
    height: var(--tab-height); padding: 6px 5px calc(7px + env(safe-area-inset-bottom)); background: var(--cx-bg); border-top: 1px solid var(--cx-edge);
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
  .cx :is(#cx-sheet,#cx-jump) button { min-width: 44px; min-height: 44px; border: 0; font-size: 17px; }
  .cx-switch-title, #cx-jump button span:last-child { display: block; }
  #cx-jump button span:first-child, #cx-results kbd { display: none; }
  #cx-jump .cx-tools { background: var(--cx-surface); border-radius: var(--cx-radius); margin-top: 12px; padding: 3px 4px 3px 12px; }
  #cx-jump button { background: transparent; }
  .cx-pack-links a { padding: 14px 0; border-bottom: 1px solid var(--cx-edge); }
  .cx-inspect:has(> :only-child) > :first-child { display: block; }
  #cx-sheet h2 { font-size: 23px; }
  #cx-sheet .cx-tools, #cx-jump .cx-switch-title { touch-action: none; user-select: none; }
  #cx-sheet article { margin-top: 16px; }
  #cx-sheet h1 { font-size: 30px; margin: 14px 0 8px; }
  #cx-sheet article p + p { border-top: 1px solid var(--cx-edge); padding-top: 16px; color: inherit; font-size: 16px; line-height: 1.55; }
  #cx-sheet .cx-open-term { display: flex; justify-content: center; background: var(--cx-accent); color: var(--cx-accent-ink); margin: 18px 0 6px; border-radius: var(--cx-radius); font-weight: 600; }
  #cx-sheet .cx-open-term svg { color: inherit; }
  #cx-sheet .cx-step { flex-wrap: nowrap; border: 0; padding: 0; margin-bottom: 0; color: var(--cx-accent); }
  #cx-sheet [data-return] { display: none; }
}
@media(max-height: 500px) {
  .cx header { padding-block: 4px; }
  .cx-hero { padding-block: 10px; }
  .cx-inspect article { position: static; padding: 14px; }
  .cx-prompt { padding-block: 6px; }
  .cx dialog { max-height: 92dvh; }
  #cx-complete { max-height: 28dvh; }
  .cx .cx-tabs { height: calc(54px + env(safe-area-inset-bottom)); padding-block: 4px; }
}
`;
