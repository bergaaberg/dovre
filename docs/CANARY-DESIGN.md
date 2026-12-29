# Canary Design System

All canary styles are composed under [`src/canary/style/`](../src/canary/style/) and re-exported as `CANARY_STYLE` from [`src/ui/style.ts`](../src/ui/style.ts). Production `STYLE` and `STYLE_PATH` remain completely untouched.

## Skins (3C decision)

The canary uses semantic `--cx-*` tokens with two built-in skins selectable via `?skin=editorial|workbench` (strict allowlist in `normalizeSkin`; invalid values fall back to `editorial`):

- **Warm Editorial (`editorial`, default):** parchment surfaces, spruce/sea accent, serif display headings (`Sitka, Georgia, serif`), relaxed spacing (`--cx-pad: clamp(20px, 3.5vw, 56px)`, `--cx-gap: 24px`, `--cx-row-py: 16px`).
- **Slate Workbench (`workbench`):** cool slate neutrals, cobalt accent, sans display headings (`var(--cx-sans)`), tighter density (`--cx-pad: clamp(14px, 2.5vw, 36px)`, `--cx-gap: 16px`, `--cx-row-py: 11px`).
- **Terminal (`data-terminal="true"`):** dark slate-teal palette declared after the skin blocks so dark terminal contrast always wins regardless of selected skin.

Legacy aliases (`--paper`, `--side`, `--sea`, `--wash`, `--mut`, `--edge`) map directly onto semantic `--cx-*` tokens so existing canary rules keep working without churn.

## Verified Contrast (WCAG AA >= 4.5:1)

Every text, link, accent-button, and status pair meets WCAG AA (>= 4.5:1) in light mode, dark mode, and the dark Terminal:

| Palette | `--cx-bg` | `--cx-surface` | `--cx-raised` | `--cx-ink` | `--cx-muted` | `--cx-accent` | `--cx-accent-ink` | `--cx-accent-wash` | `--cx-ok` | `--cx-warn` | `--cx-bad` | Min ratio |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Editorial light | `#fcfbf7` | `#f1efe7` | `#ffffff` | `#272e2d` | `#596059` | `#1f6153` | `#fcfbf7` | `#e1eee7` | `#1d6546` | `#824f0b` | `#a12d28` | 5.63:1 |
| Editorial dark | `#1f221f` | `#272b27` | `#2f342f` | `#f3efe6` | `#b3bab4` | `#8fd4c2` | `#112420` | `#294039` | `#7fd8ab` | `#f2be6b` | `#ff9d94` | 6.55:1 |
| Workbench light | `#f6f8fa` | `#eef2f6` | `#ffffff` | `#1f2937` | `#526071` | `#1d568f` | `#f8fafc` | `#dfebf7` | `#16653e` | `#8a4f0a` | `#a5282c` | 5.71:1 |
| Workbench dark | `#0f1419` | `#161c24` | `#1d2530` | `#e6ecf2` | `#9fb0c2` | `#7cc4fa` | `#0c1a28` | `#1b3146` | `#6ed7a0` | `#f2be6b` | `#ff9b96` | 7.07:1 |
| Terminal dark | `#101b20` | `#15242a` | `#1a2c33` | `#e6efee` | `#a3babd` | `#91dcc3` | `#0e1f1c` | `#1c3439` | `#7fd8ab` | `#ffcb9b` | `#ff9d94` | 7.83:1 |

## Block Primitive Contract (for `#644`)

`#644` renders `#639` composable blocks using only these classes — zero inline styles and zero raw HTML from data:

- **Section:** `.cx-section`
- **Metrics:** `.cx-metrics` grid containing `.cx-metric` cards (`small` label + `strong` tabular value)
- **Bar:** `.cx-bar` with `.cx-bar-track`, `.cx-bar-seg` (optionally paired with `.cx-tone-*`), and `.cx-bar-legend`
- **Table:** `.cx-table-wrap` scroll container wrapping `.cx-table`; use `.cx-num` for right-aligned tabular numbers and `.cx-col-secondary` for columns hidden on phones (`<= 760px`)
- **Properties:** `.cx-props` `<dl>` key/value grid (stacks to one column on phones)
- **Columns:** `.cx-columns` grid of `.cx-col-group` columns holding `.cx-card` items and `.cx-meta` rows
- **Actions:** `.cx-actions` flex group for 1C confirmation forms and secondary links
- **Badges & empty state:** `.cx-badge` (optionally paired with `.cx-tone-*`) and `.cx-empty`
- **Status tones:** `.cx-tone-ok`, `.cx-tone-warn`, `.cx-tone-bad`, `.cx-tone-accent`

## Responsive Rules

- **Wide desktop:** `main` scales up to `1680px` with fluid `--cx-pad`; `.cx-list` and `.cx-timeline` widen to `92ch`; `.cx-directory` uses `1fr / 1.6fr`; `.cx-inspect` uses `1fr / 1.35fr` (and expands boards to 3 columns at `>= 1440px`).
- **Phone (`<= 760px`):** `overflow-x: clip` prevents horizontal page scroll at 320px and 390px; bottom tabs, Jump dialog, and dismissible `#cx-sheet` record sheet stay intact; `.cx-col-secondary` hides, `.cx-columns` and `.cx-props` collapse to a single column, and `.cx-metrics` drops to 2 columns (1 column at `<= 400px`).
- **Compact landscape (`max-height: 500px`):** tightens header, hero, prompt, and bottom-tab height, unsticks `.cx-inspect article`, and adjusts completion/dialog heights so controls stay reachable.

## Preserved Navigation & Behavior

Desktop sidebar, `g` jump shortcuts, `⌘/Ctrl K` command search, mobile bottom tabs, Jump dialog, dismissible `#cx-sheet` record sheets, and Terminal prompt/completions remain intact.

## Ink & Ridge

The canary shell owns motion. Packs continue to provide structured blocks with stable IDs.
Both skins use the same transitions, with colors resolved from the active skin.

Where the choice is kept per viewer, the header's switch changes the skin in place (`skin-client.ts`) with one short fade: a pack's page isn't started again and typed text stays. Only the switch's own link names a skin there.

A page that takes more than a quarter of a second to come has a thin line moving under the header until it's there. A quicker one shows nothing, and reduced motion keeps the line still.

| Cue | Trigger | Behavior |
| --- | --- | --- |
| Ink | New transcript turn or appended text | Only the new tail settles into ink. Earlier text stays still. |
| Current | Changed metric in the same view | A current travels toward the changed digits when space permits. |
| Breath | Live connection opens, drops or retries | Contours around the header mark converge or separate. They imply no percentage. |
| Trail | New turn, changed task stage or PR checks | A checkpoint joins the transcript rail or a short path traces the badge. |
| Beacon | A new or changed request on Now or Needs | One ripple per batch, with the badge left readable. |
| Summit | Successful Mark done response in Workspace | A flag rises in the task confirmation. Loading a previous confirmation or losing sight of a PR never triggers it. |

The server renders all meaningful text. Motion follows live swaps and confirmed actions,
without new timers for polling or stored transcripts. A page a pack draws itself (`app`) gets
the same tools as `motion`, and puts its text in place before anything moves. Reduced motion skips
the effects. Hidden pages stop animating. Keep confirmation and focus handling independent
of every cue.
