/**
 * A record open beside its list: the page fills the window, and the list and the record scroll on
 * their own. On phones and in very low windows the page scrolls as one, as everywhere else.
 */
export const PANES_CSS = String.raw`
@media screen and (min-width: 761px) and (min-height: 501px) {
  .cx:has(.cx-inspect) { display: flex; flex-direction: column; height: 100dvh; }
  .cx:has(.cx-inspect) > :is(header, .cx-live-banner) { flex: none; }
  .cx-frame:has(.cx-inspect) { flex: 1; min-height: 0; grid-template-rows: minmax(0,1fr); }
  .cx-frame:has(.cx-inspect) > aside { overflow-y: auto; }
  .cx-frame:has(.cx-inspect) > main { display: flex; flex-direction: column; min-height: 0; padding-bottom: 0; }
  main > .cx-step { flex: none; margin-bottom: 0; }
  main > .cx-inspect { flex: 1; min-height: 0; grid-template-rows: minmax(0,1fr); }
  .cx-inspect > * { min-height: 0; max-height: 100%; overflow-y: auto; overscroll-behavior: contain; }
  .cx-inspect > :first-child { padding: 0 8px 16px 0; }
  .cx-inspect > article { margin-top: 16px; max-height: calc(100% - 32px); }
}
@media screen and (min-width: 761px) and (max-width: 860px) and (min-height: 501px) {
  .cx-frame:has(.cx-inspect) { display: grid; grid-template: auto minmax(0,1fr) / minmax(0,1fr); }
}
`;
