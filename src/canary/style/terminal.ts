export const TERMINAL_CSS = String.raw`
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
`;
