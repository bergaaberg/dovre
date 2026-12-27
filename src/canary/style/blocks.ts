export const BLOCKS_CSS = String.raw`
/* Composable block primitives for #644 */
.cx-section { margin: 20px 0 28px; min-width: 0; }
.cx-section > p { margin: 10px 0 0; color: var(--cx-muted); }
.cx-metrics { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(180px,100%),1fr)); gap: min(var(--cx-gap),16px); margin: 16px 0; }
.cx-metric { background: var(--cx-raised); border: 1px solid var(--cx-edge); border-left: 3px solid var(--cx-edge); border-radius: var(--cx-radius); padding: 14px 16px; box-shadow: var(--cx-shadow-sm); min-width: 0; transition: border-color .14s ease, background .14s ease; }
.cx-metric[data-tone="ok"] { border-left-color: var(--cx-ok); }
.cx-metric[data-tone="warn"] { border-left-color: var(--cx-warn); }
.cx-metric[data-tone="bad"] { border-left-color: var(--cx-bad); }
.cx-metric[data-tone="accent"] { border-left-color: var(--cx-accent); }
.cx-metric small { font: 500 12px var(--cx-mono); text-transform: uppercase; letter-spacing: .8px; color: var(--cx-muted); }
.cx-metric strong { display: block; margin-top: 6px; font: 600 clamp(22px,2.2vw,30px)/1.15 var(--cx-display); font-variant-numeric: tabular-nums; }
.cx-bar { margin: 16px 0; }
.cx .cx-bar-svg { display: block; width: 100%; height: 12px; border-radius: 999px; overflow: hidden; background: var(--cx-surface); border: 1px solid var(--cx-edge); }
.cx-bar-track { display: flex; gap: 2px; width: 100%; height: 12px; border-radius: 999px; overflow: hidden; background: var(--cx-surface); border: 1px solid var(--cx-edge); }
.cx-bar-seg { min-width: 4px; height: 100%; background: var(--cx-muted); fill: var(--cx-muted); }
.cx-bar-seg.cx-tone-ok { background: var(--cx-ok); fill: var(--cx-ok); }
.cx-bar-seg.cx-tone-warn { background: var(--cx-warn); fill: var(--cx-warn); }
.cx-bar-seg.cx-tone-bad { background: var(--cx-bad); fill: var(--cx-bad); }
.cx-bar-seg.cx-tone-accent { background: var(--cx-accent); fill: var(--cx-accent); }
.cx-bar-legend { display: flex; flex-wrap: wrap; gap: 8px 16px; margin-top: 8px; font-size: 13px; color: var(--cx-muted); }
.cx-chart { margin: 16px 0; padding: 12px 14px; border: 1px solid var(--cx-edge); border-radius: var(--cx-radius); background: var(--cx-surface); box-shadow: var(--cx-shadow-sm); }
.cx-chart-plot { display: grid; grid-template-columns: auto minmax(0,1fr); gap: 4px 10px; }
.cx .cx-chart-svg { display: block; width: 100%; height: 140px; overflow: visible; }
.cx-chart-y { display: flex; flex-direction: column; justify-content: space-between; text-align: right; font: 400 12px/1 var(--cx-mono); color: var(--cx-muted); }
.cx-chart-x { grid-column: 2; display: flex; justify-content: space-between; gap: 10px; font: 400 12px var(--cx-mono); color: var(--cx-muted); }
.cx-chart-axis { stroke: var(--cx-edge); stroke-width: 1; vector-effect: non-scaling-stroke; }
.cx-chart-line { fill: none; stroke: var(--cx-accent); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
.cx-chart-line.cx-tone-ok { stroke: var(--cx-ok); }
.cx-chart-line.cx-tone-warn { stroke: var(--cx-warn); }
.cx-chart-line.cx-tone-bad { stroke: var(--cx-bad); }
.cx-chart-dot { fill: none; stroke: var(--cx-accent); stroke-width: 8; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.cx-chart-dot.cx-tone-ok { stroke: var(--cx-ok); }
.cx-chart-dot.cx-tone-warn { stroke: var(--cx-warn); }
.cx-chart-dot.cx-tone-bad { stroke: var(--cx-bad); }
.cx-chart-hit { fill: transparent; }
.cx-chart-hit:hover { fill: var(--cx-accent-wash); }
.cx-chart-key { display: inline-flex; align-items: center; gap: 6px; }
.cx-chart-swatch { width: 10px; height: 10px; border-radius: 2px; background: var(--cx-accent); }
.cx-chart-swatch.cx-tone-ok { background: var(--cx-ok); }
.cx-chart-swatch.cx-tone-warn { background: var(--cx-warn); }
.cx-chart-swatch.cx-tone-bad { background: var(--cx-bad); }
.cx-chart-bar { fill: var(--cx-accent); }
.cx-chart-bar.cx-tone-ok { fill: var(--cx-ok); }
.cx-chart-bar.cx-tone-warn { fill: var(--cx-warn); }
.cx-chart-bar.cx-tone-bad { fill: var(--cx-bad); }
.cx-chart-legend { display: flex; flex-wrap: wrap; gap: 8px 16px; margin-top: 8px; font: 500 12px var(--cx-mono); color: var(--cx-muted); }
.cx-card { display: block; background: var(--cx-raised); border: 1px solid var(--cx-edge); border-radius: var(--cx-radius-sm); padding: 12px 14px; margin-top: 10px; min-width: 0; }
.cx a.cx-metric { display: block; }
a.cx-metric, a.cx-card { text-decoration: none; color: inherit; }
a.cx-metric:hover, a.cx-card:hover { background: var(--cx-accent-wash); border-color: var(--cx-accent); }
.cx-table td a { min-height: 0; padding: 0; display: inline; text-decoration: none; color: var(--cx-accent); }
.cx-props dd a { min-height: 0; padding: 0; display: inline; }
.cx-bar-legend a { min-height: 0; padding: 0; display: inline; }
.cx-table-wrap { width: 100%; max-width: 100%; overflow-x: auto; border: 1px solid var(--cx-edge); border-radius: var(--cx-radius); background: var(--cx-raised); box-shadow: var(--cx-shadow-sm); margin: 16px 0; }
.cx-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.cx-table th, .cx-table td { padding: var(--cx-row-py) 14px; text-align: left; border-bottom: 1px solid var(--cx-edge); vertical-align: top; }
.cx-table thead th { font: 500 12px var(--cx-mono); text-transform: uppercase; letter-spacing: .7px; color: var(--cx-muted); background: var(--cx-surface); white-space: nowrap; }
.cx-table tbody tr:hover { background: var(--cx-hover); }
.cx-table tbody tr:last-child td { border-bottom: 0; }
.cx-table .cx-num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.cx-nowrap { white-space: nowrap; }
.cx-props { display: grid; grid-template-columns: minmax(110px,max-content) minmax(0,1fr); gap: 8px 18px; margin: 16px 0; padding: 14px 16px; background: var(--cx-surface); border: 1px solid var(--cx-edge); border-radius: var(--cx-radius); box-shadow: var(--cx-shadow-sm); }
.cx-props dt { color: var(--cx-muted); font: 500 12px var(--cx-mono); text-transform: uppercase; letter-spacing: .6px; }
.cx-props dd { margin: 0; min-width: 0; color: var(--cx-ink); }
.cx-columns { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(240px,100%),1fr)); gap: min(var(--cx-gap),18px); margin: 16px 0; }
.cx-col-group { background: var(--cx-surface); border: 1px solid var(--cx-edge); border-radius: var(--cx-radius); padding: 14px; min-width: 0; }
.cx-card { background: var(--cx-raised); border: 1px solid var(--cx-edge); border-radius: var(--cx-radius-sm); padding: 12px 14px; margin-top: 10px; min-width: 0; }
.cx-meta { display: flex; flex-wrap: wrap; gap: 6px 10px; margin-top: 8px; font: 400 12px var(--cx-mono); color: var(--cx-muted); }
.cx-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 16px 0; }
.cx-action-form { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.cx-action-field { display: inline-flex; align-items: center; gap: 6px; font: 500 13px var(--cx-sans); color: var(--cx-muted); white-space: nowrap; }
.cx-action-long { flex: 1 1 100%; flex-direction: column; align-items: stretch; white-space: normal; }
.cx-action-long textarea { width: 100%; box-sizing: border-box; padding: 10px 12px; border: 1px solid var(--cx-edge); border-radius: var(--cx-radius-sm); background: var(--cx-raised); color: var(--cx-ink); font: 400 15px/1.5 var(--cx-sans); resize: vertical; }
.cx-action-form:has(textarea) { flex: 1 1 100%; }
.cx-actions button, .cx-actions summary { white-space: nowrap; }
.cx .cx-rex:has(> .cx-act-menu) { margin: 14px 0 20px; padding: 0; background: none; border: 0; }
.cx .cx-act-menu { max-width: 420px; }
.cx .cx-act-menu summary, .cx .cx-act-menu[open] summary, .cx .cx-act-menu .cx-action-form > button { min-height: 44px; padding: 10px 14px; background: transparent; color: var(--cx-ink); border-color: var(--cx-edge); font: 500 14px/1.5 var(--cx-sans); }
.cx-act-menu > summary { width: fit-content; }
.cx-act-menu > summary::after { content: " ▾"; color: var(--cx-muted); }
.cx-act-menu[open] > summary::after { content: " ▴"; }
.cx-act-menu > .cx-actions { flex-direction: column; align-items: stretch; gap: 0; margin: 8px 0 0; border: 1px solid var(--cx-edge); border-radius: var(--cx-radius); overflow: hidden; }
.cx-act-menu .cx-action-form { display: block; }
.cx-act-menu .cx-action-form + .cx-action-form { border-top: 1px solid var(--cx-edge); }
.cx .cx-act-menu .confirm > summary, .cx .cx-act-menu .cx-action-form > button { width: 100%; box-sizing: border-box; border: 0; border-radius: 0; text-align: left; }
.cx .cx-act-menu .confirm-body { margin: 0; padding: 0 14px 14px; border: 0; }
.cx-action-field :is(input[type="text"],select) { min-height: 38px; padding: 6px 10px; border: 1px solid var(--cx-edge); border-radius: var(--cx-radius-sm); background: var(--cx-raised); color: var(--cx-ink); font: 400 14px var(--cx-sans); }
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
.cx-stream { margin: 16px 0; border: 1px solid var(--cx-edge); border-radius: var(--cx-radius); background: var(--cx-surface); box-shadow: var(--cx-shadow-sm); overflow: hidden; }
.cx-stream-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 14px; border-bottom: 1px solid var(--cx-edge); }
.cx-stream-status { font-weight: 600; }
.cx-stream-log { max-height: 55vh; overflow-y: auto; padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }
.cx-stream-entry { padding: 10px 12px; border: 1px solid var(--cx-edge); border-radius: var(--cx-radius-sm); background: var(--cx-raised); }
.cx-stream-meta { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; margin-bottom: 6px; font: 500 12px var(--cx-mono); color: var(--cx-muted); }
.cx-thread { display: flex; flex-direction: column; gap: 12px; margin: 16px 0; }
.cx-letter { padding: 14px 16px; border: 1px solid var(--cx-edge); border-radius: var(--cx-radius); background: var(--cx-raised); }
.cx-letter[data-role="assistant"] { background: var(--cx-accent-wash); margin-inline-start: 24px; }
.cx .cx-letter header { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; margin-bottom: 8px; padding: 0; border: 0; background: none; }
.cx .cx-letter header strong { min-width: 0; font: 600 16px/1.4 var(--cx-sans); letter-spacing: 0; white-space: normal; flex-shrink: 1; }
.cx .cx-letter header small { display: block; }
.cx-letter-text { max-width: 72ch; font: 400 15px/1.6 var(--cx-sans); color: var(--cx-ink); white-space: pre-wrap; overflow-wrap: break-word; }
.cx-stream-text { margin: 0; font: 400 13px/1.5 var(--cx-mono); color: var(--cx-ink); white-space: pre-wrap; word-break: break-word; }
.cx-tabs-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 12px 0; padding: 6px; border: 1px solid var(--cx-edge); border-radius: var(--cx-radius); background: var(--cx-surface); box-shadow: var(--cx-shadow-sm); }
.cx .cx-tab { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 6px 12px; border-radius: var(--cx-radius-sm); font: 500 13px var(--cx-sans); text-decoration: none; white-space: nowrap; }
.cx .cx-tab[aria-current="page"] { background: var(--cx-raised); color: var(--cx-accent); font-weight: 600; border: 1px solid var(--cx-edge); }
.cx-tab-count { display: inline; font: 500 12px var(--cx-mono); color: var(--cx-muted); }
.cx-surface { margin: 16px 0; border: 1px solid var(--cx-edge); border-radius: var(--cx-radius); background: var(--cx-surface); box-shadow: var(--cx-shadow-sm); overflow: hidden; }
.cx-surface-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 12px; border-bottom: 1px solid var(--cx-edge); }
.cx-surface-badge { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--cx-edge); background: var(--cx-raised); color: var(--cx-muted); font: 500 11px/1.4 var(--cx-mono); text-transform: uppercase; letter-spacing: .6px; }
.cx-surface-fallback { margin: 0; padding: 12px 14px; overflow-x: auto; font: 400 13px/1.5 var(--cx-mono); color: var(--cx-ink); background: var(--cx-raised); white-space: pre; }
.cx-surface-body { overflow-x: auto; background: var(--cx-raised); font: 400 13px/1.5 var(--cx-mono); }
.cx-diff-line { padding: 1px 14px; white-space: pre; color: var(--cx-ink); }
.cx-diff-line[data-diff="add"] { color: var(--cx-ok); background: var(--cx-surface); }
.cx-diff-line[data-diff="del"] { color: var(--cx-bad); background: var(--cx-surface); }
.cx-diff-line[data-diff="hunk"] { color: var(--cx-accent); font-weight: 600; }
.cx-diff-stat { font: 500 12px var(--cx-mono); color: var(--cx-muted); white-space: nowrap; }
.cx-diff-files { display: flex; flex-wrap: wrap; gap: 6px 10px; padding: 8px 12px; border-bottom: 1px solid var(--cx-edge); background: var(--cx-surface); }
.cx-diff-file { display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px; border-radius: 6px; border: 1px solid var(--cx-edge); background: var(--cx-raised); font: 400 12px var(--cx-mono); color: var(--cx-ink); }
.cx-diff-num { display: inline-block; width: 3.4ch; margin-right: 8px; text-align: right; color: var(--cx-muted); user-select: none; }
.cx-diff-mark { background: var(--cx-accent-wash); color: inherit; border-radius: 3px; padding: 0 2px; font-weight: 600; }
.cx-diff-line[data-diff="add"] .cx-diff-mark { color: var(--cx-ok); outline: 1px solid var(--cx-ok); }
.cx-diff-line[data-diff="del"] .cx-diff-mark { color: var(--cx-bad); outline: 1px solid var(--cx-bad); }
.cx-log-stat { font: 500 12px var(--cx-mono); color: var(--cx-muted); white-space: nowrap; }
.cx-log-clusters { display: flex; flex-direction: column; gap: 6px; padding: 8px 12px; border-bottom: 1px solid var(--cx-edge); background: var(--cx-surface); }
.cx-log-cluster { display: flex; align-items: baseline; gap: 8px; font: 400 12px/1.4 var(--cx-mono); color: var(--cx-ink); overflow-wrap: break-word; }
.cx-log-line { display: flex; gap: 8px; padding: 1px 14px; white-space: pre; color: var(--cx-ink); }
.cx-log-line[data-level="error"] { color: var(--cx-bad); background: var(--cx-surface); font-weight: 600; }
.cx-log-line[data-level="warn"] { color: var(--cx-warn); }
.cx-log-line[data-level="debug"] { color: var(--cx-muted); }
.cx-log-num { display: inline-block; width: 3.4ch; flex: none; text-align: right; color: var(--cx-muted); user-select: none; }
.cx-log-loc { flex: none; color: var(--cx-accent); }
.cx-md { padding: 14px 16px; background: var(--cx-raised); color: var(--cx-ink); font: 400 14px/1.6 var(--cx-sans); overflow-wrap: break-word; }
.cx-md-h { font: 600 16px/1.3 var(--cx-display); margin: 14px 0 6px; color: var(--cx-ink); }
.cx-md > .cx-md-h:first-child { margin-top: 0; }
.cx-md-p { margin: 0 0 10px; color: var(--cx-ink); }
.cx-md-p:last-child { margin-bottom: 0; }
.cx-md-quote { margin: 10px 0; padding: 6px 12px; border-left: 3px solid var(--cx-accent); background: var(--cx-surface); color: var(--cx-muted); border-radius: 0 var(--cx-radius-sm) var(--cx-radius-sm) 0; }
.cx-md-link { color: var(--cx-accent); text-decoration: underline; }
.cx-md-check { display: inline-block; width: 1.4em; font-family: var(--cx-mono); color: var(--cx-muted); }
.cx-md-check[data-checked="true"] { color: var(--cx-ok); }
.cx-md-list { margin: 0 0 10px; padding-left: 20px; }
.cx-md-list li { margin: 3px 0; }
.cx-md-code { font: 400 12.5px var(--cx-mono); padding: 1px 5px; border-radius: 4px; background: var(--cx-surface); border: 1px solid var(--cx-edge); }
.cx-md-pre { margin: 10px 0; padding: 12px 14px; overflow-x: auto; border-radius: var(--cx-radius-sm); background: var(--cx-surface); border: 1px solid var(--cx-edge); font: 400 12.5px/1.5 var(--cx-mono); }
`;
