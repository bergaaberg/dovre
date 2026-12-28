export const BLOCKS_CSS = String.raw`
/* Composable block primitives for #644 */
.cx-section { margin: 20px 0 28px; min-width: 0; }
.cx-section > p { margin: 10px 0 0; color: var(--cx-muted); }
.cx-metrics { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(140px,100%),1fr)); gap: 8px; margin: 10px 0; }
.cx-metric { background: var(--cx-fill); border-radius: var(--cx-radius); padding: 14px 18px; min-width: 0; transition: background .14s ease; }
.cx-metric small { font: 500 13px/1.4 var(--cx-sans); color: var(--cx-muted); }
.cx-metric strong { display: block; margin-top: 3px; font: 600 22px/1.2 var(--cx-display); font-variant-numeric: tabular-nums; }
.cx-bar { margin: 16px 0; }
.cx .cx-bar-svg { display: block; width: 100%; height: 12px; border-radius: 999px; overflow: hidden; background: var(--cx-fill); }
.cx-bar-track { display: flex; gap: 2px; width: 100%; height: 12px; border-radius: 999px; overflow: hidden; background: var(--cx-fill); }
.cx-bar-seg { min-width: 4px; height: 100%; background: var(--cx-muted); fill: var(--cx-muted); }
.cx-bar-seg.cx-tone-ok { background: var(--cx-ok); fill: var(--cx-ok); }
.cx-bar-seg.cx-tone-warn { background: var(--cx-warn); fill: var(--cx-warn); }
.cx-bar-seg.cx-tone-bad { background: var(--cx-bad); fill: var(--cx-bad); }
.cx-bar-seg.cx-tone-accent { background: var(--cx-accent); fill: var(--cx-accent); }
.cx-bar-legend { display: flex; flex-wrap: wrap; gap: 8px 16px; margin-top: 8px; font-size: 13px; color: var(--cx-muted); }
.cx-chart { margin: 10px 0; padding: 14px 18px; border-radius: var(--cx-radius); background: var(--cx-fill); }
.cx-chart-plot { display: grid; grid-template-columns: auto minmax(0,1fr); gap: 4px 10px; }
.cx .cx-chart-svg { display: block; width: 100%; height: 140px; overflow: visible; }
.cx-chart-y { display: flex; flex-direction: column; justify-content: space-between; text-align: right; font: 400 12px/1 var(--cx-sans); color: var(--cx-muted); }
.cx-chart-x { grid-column: 2; display: flex; justify-content: space-between; gap: 10px; font: 400 12px var(--cx-sans); color: var(--cx-muted); }
.cx-chart-axis { stroke: var(--cx-edge); stroke-width: 1; vector-effect: non-scaling-stroke; }
.cx-chart-line { fill: none; stroke: var(--cx-accent); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
.cx-chart-line.cx-tone-neutral { stroke: color-mix(in srgb, var(--cx-muted) 50%, transparent); }
.cx-chart-line.cx-tone-ok { stroke: var(--cx-ok); }
.cx-chart-line.cx-tone-warn { stroke: var(--cx-warn); }
.cx-chart-line.cx-tone-bad { stroke: var(--cx-bad); }
.cx-chart-dot { fill: none; stroke: var(--cx-accent); stroke-width: 8; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.cx-chart-dot.cx-tone-neutral { stroke: color-mix(in srgb, var(--cx-muted) 50%, transparent); }
.cx-chart-dot.cx-tone-ok { stroke: var(--cx-ok); }
.cx-chart-dot.cx-tone-warn { stroke: var(--cx-warn); }
.cx-chart-dot.cx-tone-bad { stroke: var(--cx-bad); }
.cx-chart-hit { fill: transparent; }
.cx-chart-hit:hover { fill: var(--cx-accent-wash); }
.cx-chart-key { display: inline-flex; align-items: center; gap: 6px; }
.cx-chart-swatch { width: 10px; height: 10px; border-radius: 2px; background: var(--cx-accent); }
.cx-chart-swatch.cx-tone-neutral { background: color-mix(in srgb, var(--cx-muted) 50%, transparent); }
.cx-chart-swatch.cx-tone-ok { background: var(--cx-ok); }
.cx-chart-swatch.cx-tone-warn { background: var(--cx-warn); }
.cx-chart-swatch.cx-tone-bad { background: var(--cx-bad); }
.cx-chart-bar { fill: var(--cx-accent); }
.cx-chart-bar.cx-tone-neutral { fill: color-mix(in srgb, var(--cx-muted) 50%, transparent); }
.cx-chart-bar.cx-tone-ok { fill: var(--cx-ok); }
.cx-chart-bar.cx-tone-warn { fill: var(--cx-warn); }
.cx-chart-bar.cx-tone-bad { fill: var(--cx-bad); }
.cx-chart-legend { display: flex; flex-wrap: wrap; gap: 8px 16px; margin-top: 8px; font: 500 12px var(--cx-sans); color: var(--cx-muted); }
.cx-card { display: block; background: var(--cx-fill); border-radius: var(--cx-radius-sm); padding: 12px 14px; margin-top: 8px; min-width: 0; }
.cx a.cx-metric { display: block; }
a.cx-metric, a.cx-card { text-decoration: none; color: inherit; }
a.cx-metric:hover, a.cx-card:hover { background: var(--cx-accent-wash); }
.cx-table td a { min-height: 0; padding: 0; display: inline; text-decoration: none; color: var(--cx-accent); }
.cx-props dd a { min-height: 0; padding: 0; display: inline; }
/* A fact that opens something looks like a link, unless its colour already says how it stands. */
.cx-props dd a:not(.cx-tone-ok, .cx-tone-warn, .cx-tone-bad) { color: var(--cx-accent); }
.cx-bar-legend a { min-height: 0; padding: 0; display: inline; }
.cx-table-wrap { width: 100%; max-width: 100%; overflow-x: auto; border-radius: var(--cx-radius); background: var(--cx-fill); margin: 10px 0; }
.cx-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.cx-table th, .cx-table td { padding: var(--cx-row-py) 18px; text-align: left; vertical-align: top; }
.cx-table tbody tr + tr td { border-top: 1px solid var(--cx-line); }
.cx-table thead th { padding-bottom: 4px; font: 500 13px/1.4 var(--cx-sans); color: var(--cx-muted); white-space: nowrap; }
.cx-table tbody tr:hover { background: var(--cx-fill); }
.cx-table .cx-num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.cx-nowrap { white-space: nowrap; }
.cx-props { display: grid; grid-template-columns: minmax(110px,max-content) minmax(0,1fr); margin: 10px 0; padding: 4px 18px; background: var(--cx-fill); border-radius: var(--cx-radius); }
.cx-props > * { padding: 10px 0; }
.cx-props dt ~ dt, .cx-props dt ~ dt + dd { border-top: 1px solid var(--cx-line); }
.cx-props dt { padding-right: 24px; color: var(--cx-muted); font: 500 13px/1.75 var(--cx-sans); }
.cx-props dd { margin: 0; min-width: 0; color: var(--cx-ink); }
.cx-columns { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(240px,100%),1fr)); gap: 12px; margin: 10px 0; }
.cx-col-group { background: var(--cx-fill); border-radius: var(--cx-radius); padding: 14px; min-width: 0; }
.cx-meta { display: flex; flex-wrap: wrap; gap: 6px 10px; margin-top: 8px; font: 400 12px var(--cx-sans); color: var(--cx-muted); }
.cx-empty { padding: 18px; border-radius: var(--cx-radius); color: var(--cx-muted); font-size: 14px; background: var(--cx-fill); }
.cx-tone-ok { color: var(--cx-ok); }
.cx-tone-warn { color: var(--cx-warn); }
.cx-tone-bad { color: var(--cx-bad); }
.cx-tone-accent { color: var(--cx-accent); }
.cx-stream { margin: 10px 0; border-radius: var(--cx-radius); background: var(--cx-fill); overflow: hidden; }
.cx-stream-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 14px 18px 4px; }
.cx-stream-status { font-weight: 600; }
.cx-stream-log { max-height: 55vh; overflow-y: auto; padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }
.cx-stream-entry { padding: 10px 14px; border-radius: var(--cx-radius-sm); background: var(--cx-fill); }
.cx-stream-meta { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; margin-bottom: 6px; font: 500 12px var(--cx-sans); color: var(--cx-muted); }
.cx-thread { display: flex; flex-direction: column; gap: 12px; margin: 16px 0; }
.cx-letter { padding: 14px 18px; border-radius: var(--cx-radius); background: var(--cx-fill); }
.cx-letter[data-role="assistant"] { background: var(--cx-accent-wash); margin-inline-start: 24px; }
.cx .cx-letter header { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; margin-bottom: 8px; padding: 0; border: 0; background: none; }
.cx .cx-letter header strong { min-width: 0; font: 600 16px/1.4 var(--cx-sans); letter-spacing: 0; white-space: normal; flex-shrink: 1; }
.cx .cx-letter header small { display: block; }
.cx-letter-text { max-width: 72ch; font: 400 15px/1.6 var(--cx-sans); color: var(--cx-ink); white-space: pre-wrap; overflow-wrap: break-word; }
.cx-stream-text { margin: 0; font: 400 13px/1.5 var(--cx-mono); color: var(--cx-ink); white-space: pre-wrap; word-break: break-word; }
.cx-push { margin: 10px 0; }
.cx .cx-push-say { margin: 0 0 12px; }
.cx-push-actions:empty, .cx-push-list:empty { display: none; }
.cx-push-actions { margin: 0; }
.cx-push-list { margin: 10px 0; padding: 0; list-style: none; border-radius: var(--cx-radius); background: var(--cx-fill); }
.cx-push-list li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 16px; }
.cx-push-list li + li { border-top: 1px solid var(--cx-line); }
.cx-push-list small { display: block; color: var(--cx-muted); }
.cx-push-list .cx-rex { margin: 0; }
.cx-surface { margin: 10px 0; border-radius: var(--cx-radius); background: var(--cx-fill); overflow: hidden; }
.cx-surface-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 14px; }
.cx-surface-fallback { margin: 0; padding: 4px 18px 16px; overflow-x: auto; font: 400 13px/1.5 var(--cx-mono); color: var(--cx-ink); white-space: pre; }
.cx-surface-body { overflow-x: auto; padding-bottom: 12px; font: 400 13px/1.5 var(--cx-mono); }
.cx-diff-line { padding: 1px 14px; white-space: pre; color: var(--cx-ink); }
.cx-diff-line[data-diff="add"] { color: var(--cx-ok); background: var(--cx-ok-wash); }
.cx-diff-line[data-diff="del"] { color: var(--cx-bad); background: var(--cx-bad-wash); }
.cx-diff-line[data-diff="hunk"] { color: var(--cx-accent); font-weight: 600; }
.cx-diff-stat { font: 500 12px var(--cx-mono); color: var(--cx-muted); white-space: nowrap; }
.cx-diff-files { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 14px 12px; }
.cx-diff-file { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; background: var(--cx-fill); font: 400 12px var(--cx-mono); color: var(--cx-ink); }
.cx-diff-num { display: inline-block; width: 3.4ch; margin-right: 8px; text-align: right; color: var(--cx-muted); user-select: none; }
.cx-diff-mark { background: var(--cx-accent-wash); color: inherit; border-radius: 3px; padding: 0 2px; font-weight: 600; }
.cx-diff-line[data-diff="add"] .cx-diff-mark { color: var(--cx-ok); outline: 1px solid var(--cx-ok); }
.cx-diff-line[data-diff="del"] .cx-diff-mark { color: var(--cx-bad); outline: 1px solid var(--cx-bad); }
.cx-log-stat { font: 500 12px var(--cx-mono); color: var(--cx-muted); white-space: nowrap; }
.cx-log-clusters { display: flex; flex-direction: column; gap: 6px; padding: 0 14px 12px; }
.cx-log-cluster { display: flex; align-items: baseline; gap: 8px; font: 400 12px/1.4 var(--cx-mono); color: var(--cx-ink); overflow-wrap: break-word; }
.cx-log-line { display: flex; gap: 8px; padding: 1px 14px; white-space: pre; color: var(--cx-ink); }
.cx-log-line[data-level="error"] { color: var(--cx-bad); background: var(--cx-bad-wash); font-weight: 600; }
.cx-log-line[data-level="warn"] { color: var(--cx-warn); }
.cx-log-line[data-level="debug"] { color: var(--cx-muted); }
.cx-log-num { display: inline-block; width: 3.4ch; flex: none; text-align: right; color: var(--cx-muted); user-select: none; }
.cx-log-loc { flex: none; color: var(--cx-accent); }
.cx-md { padding: 4px 18px 16px; color: var(--cx-ink); font: 400 14px/1.6 var(--cx-sans); overflow-wrap: break-word; }
.cx-md-h { font: 600 16px/1.3 var(--cx-display); margin: 14px 0 6px; color: var(--cx-ink); }
.cx-md > .cx-md-h:first-child { margin-top: 0; }
.cx-md-p { margin: 0 0 10px; color: var(--cx-ink); }
.cx-md-p:last-child { margin-bottom: 0; }
.cx-md-quote { margin: 10px 0; padding: 10px 14px; background: var(--cx-fill); color: var(--cx-muted); border-radius: var(--cx-radius-sm); }
.cx .cx-md-link { display: inline; min-height: 0; padding: 0; color: var(--cx-accent); text-decoration: underline; }
.cx-md-check { display: inline-block; width: 1.4em; font-family: var(--cx-mono); color: var(--cx-muted); }
.cx-md-check[data-checked="true"] { color: var(--cx-ok); }
.cx-md-list { margin: 0 0 10px; padding-left: 20px; }
.cx-md-list li { margin: 3px 0; }
.cx-md-code { font: 400 12.5px var(--cx-mono); padding: 2px 6px; border-radius: 6px; background: var(--cx-tint); }
.cx-md-pre { margin: 10px 0; padding: 12px 14px; overflow-x: auto; border-radius: var(--cx-radius-sm); background: var(--cx-fill); font: 400 12.5px/1.5 var(--cx-mono); }
.cx-sql-stat { font: 500 12px var(--cx-mono); color: var(--cx-muted); white-space: nowrap; }
.cx-sql { padding: 8px 0; background: var(--cx-raised); font: 400 13px/1.5 var(--cx-mono); }
.cx-sql-line { display: flex; gap: 8px; padding: 1px 14px; white-space: pre; color: var(--cx-ink); }
.cx-sql-num { display: inline-block; width: 3.4ch; flex: none; text-align: right; color: var(--cx-muted); user-select: none; }
.cx-sql-tok[data-tok="kw"] { color: var(--cx-accent); font-weight: 600; }
.cx-sql-tok[data-tok="num"] { color: var(--cx-accent); }
.cx-sql-tok[data-tok="comment"] { color: var(--cx-muted); font-style: italic; }
.cx-sql-tok[data-tok="op"] { color: var(--cx-muted); }
.cx-pq-stat { font: 500 12px var(--cx-mono); color: var(--cx-muted); white-space: nowrap; }
.cx-pq-schema { padding: 8px 0; background: var(--cx-raised); font: 400 13px/1.5 var(--cx-mono); }
.cx-pq-col { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 12px; padding: 3px 14px; border-bottom: 1px solid var(--cx-edge); white-space: pre; }
.cx-pq-col:last-child { border-bottom: 0; }
.cx-pq-name { color: var(--cx-ink); font-weight: 600; }
.cx-pq-type { color: var(--cx-accent); font-size: 12px; }
.cx-pq-type[data-kind="group"] { color: var(--cx-muted); }
.cx-pq-meta { color: var(--cx-muted); font-size: 12px; margin-inline-start: auto; }
.cx-json-stat { font: 500 12px var(--cx-mono); color: var(--cx-muted); white-space: nowrap; }
.cx-json { padding: 8px 0; background: var(--cx-raised); font: 400 13px/1.5 var(--cx-mono); }
.cx-json-line { display: flex; gap: 8px; padding: 1px 14px; white-space: pre; color: var(--cx-ink); }
.cx-json-num { display: inline-block; width: 3.4ch; flex: none; text-align: right; color: var(--cx-muted); user-select: none; }
.cx-json-tok[data-tok="key"] { color: var(--cx-accent); font-weight: 600; }
.cx-json-tok[data-tok="num"], .cx-json-tok[data-tok="bool"] { color: var(--cx-accent); }
.cx-json-tok[data-tok="null"], .cx-json-tok[data-tok="punct"] { color: var(--cx-muted); }
/* Pack-owned live input IntelliSense (#747) */
.cx-assist-wrap { display: flex; flex-direction: column; gap: 6px; width: 100%; min-width: 0; position: relative; }
.cx-assist-wrap .cx-assist-input { width: 100%; font: 400 13px/1.5 var(--cx-mono); box-sizing: border-box; }
.cx-assist-ribbon { display: flex; flex-direction: column; gap: 2px; max-height: 240px; overflow-y: auto; padding: 4px; border: 1px solid var(--cx-edge); border-radius: var(--cx-radius-sm); background: var(--cx-surface); }
.cx-assist-ribbon[hidden] { display: none; }
.cx-assist-wrap .cx-assist-opt { display: flex; justify-content: flex-start; align-items: center; gap: 8px; width: 100%; min-height: 32px; padding: 6px 10px; border: 0; border-radius: 6px; background: transparent; color: var(--cx-ink); font: 400 13px/1.3 var(--cx-mono); text-align: left; cursor: pointer; }
.cx-assist-wrap .cx-assist-opt:hover, .cx-assist-wrap .cx-assist-opt[aria-selected="true"] { background: var(--cx-accent-wash); color: var(--cx-ink); }
.cx-assist-kind { flex: none; padding: 1px 6px; border-radius: 4px; background: var(--cx-fill); color: var(--cx-muted); font: 600 10px/1.4 var(--cx-sans); text-transform: uppercase; letter-spacing: .04em; }
.cx-assist-kind[data-kind="table"], .cx-assist-kind[data-kind="view"] { color: var(--cx-accent); background: var(--cx-accent-wash); }
.cx-assist-kind[data-kind="kw"] { color: var(--cx-ink); background: var(--cx-tint); }
.cx-assist-label { flex: 0 1 auto; min-width: 0; white-space: pre; overflow: hidden; text-overflow: ellipsis; }
.cx-assist-detail { flex: none; margin-inline-start: auto; color: var(--cx-muted); font: 400 11px/1.3 var(--cx-sans); white-space: nowrap; }
.cx-assist-tools { display: flex; flex-wrap: wrap; gap: 6px; }
.cx-assist-key { min-height: 30px; padding: 4px 10px; border: 1px solid var(--cx-edge); border-radius: 6px; background: var(--cx-fill); color: var(--cx-ink); font: 500 12px/1.2 var(--cx-mono); cursor: pointer; white-space: nowrap; }
.cx-assist-key:hover { background: var(--cx-accent-wash); }
.cx-assist-fmt { border-color: var(--cx-accent); color: var(--cx-accent); background: var(--cx-accent-wash); }
/* The hidden copy anchors suggestions without changing textarea selection or undo. */
.cx-sql-editor { position: relative; display: block; }
.cx .cx-sql-editor textarea.cx-assist-input { display: block; min-height: 216px; padding: 12px 14px; font: 400 14px/1.5 var(--cx-mono); }
.cx-sql-editor .cx-sql-mirror { position: absolute; inset: 0; padding: 12px 14px; pointer-events: none; overflow: hidden; color: transparent; font: 400 14px/1.5 var(--cx-mono); white-space: pre-wrap; overflow-wrap: break-word; }
.cx-sql-caret { anchor-name: --sql-caret; display: inline-block; height: 1em; vertical-align: text-bottom; }
.cx-sql-ghost { color: var(--cx-muted); background: var(--cx-accent-wash); }
.cx-sql-assist { anchor-scope: --sql-caret; }
.cx .cx-sql-assist .cx-sql-mode { align-self: flex-start; font: 500 12px var(--cx-sans); }
.cx-sql-assist .cx-assist-detail { white-space: normal; overflow-wrap: break-word; min-width: 0; flex: 0 1 auto; }
.cx-sql-assist .cx-assist-opt { white-space: normal; }
.cx-sql-assist .cx-assist-opt[aria-selected="true"] { background: var(--cx-accent-wash); }
.cx-sql-assist .cx-sql-mode[aria-pressed="true"] { background: var(--cx-accent); color: var(--cx-accent-ink); }
@media (max-width: 760px) {
  .cx .cx-sql-editor textarea.cx-assist-input, .cx-sql-editor .cx-sql-mirror { font-size: 16px; }
  .cx-sql-assist .cx-assist-opt { max-width: 100%; }
}
@media (min-width: 761px) {
  .cx-sql-inline .cx-assist-opt[aria-selected="false"] { display: none; }
  @supports (anchor-scope: --sql-caret) and (top: anchor(bottom)) {
    .cx-sql-assist:not(.cx-sql-inline) .cx-assist-ribbon {
      position: absolute; position-anchor: --sql-caret; z-index: 6;
      top: calc(anchor(bottom) + 5px); left: clamp(0px, anchor(left), max(0px, 100% - 400px));
      width: min(400px, 100%); max-height: 196px; background: var(--cx-raised); box-shadow: var(--cx-shadow);
    }
  }
}
.cx-assist-status { font: 400 12px/1.4 var(--cx-sans); color: var(--cx-muted); }
.cx-assist-status[data-tone="bad"] { color: var(--cx-bad); }
.cx-assist-status[hidden] { display: none; }
`;
