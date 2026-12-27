export const TOKENS_CSS = String.raw`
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
  --cx-radius: 16px;
  --cx-radius-sm: 10px;
  /* Soft: shapes are tints of the ink, so they sit right on any ground. Fill holds things, tint is pressed. */
  --cx-fill: color-mix(in srgb, var(--cx-ink) 6%, transparent);
  --cx-tint: color-mix(in srgb, var(--cx-ink) 11%, transparent);
  --cx-tint-strong: color-mix(in srgb, var(--cx-ink) 18%, transparent);
  --cx-line: color-mix(in srgb, var(--cx-ink) 9%, transparent);
  --cx-ok-wash: color-mix(in srgb, var(--cx-ok) 9%, transparent);
  --cx-warn-wash: color-mix(in srgb, var(--cx-warn) 9%, transparent);
  --cx-bad-wash: color-mix(in srgb, var(--cx-bad) 9%, transparent);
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
  overflow-wrap: break-word;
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
}
`;
