/**
 * The theme switch, in place: only the colours, type and spacing change, so nothing on the page starts over
 * and what's half typed stays. Only where the choice is kept for whoever looks (`data-kept`); elsewhere it
 * lives in the address, and the link is followed as it is.
 */
export const skinScript = String.raw`
let skinKeeping = 0;
/** The switch names the skin it leads to. */
function nameSwitch(link, skin) {
  const to = new URL(link.href);
  to.searchParams.set("skin", skin);
  link.href = to.pathname + to.search;
  link.textContent = skin === "workbench" ? "Workbench" : "Editorial";
}
function syncSkin(page) {
  const root = document.querySelector(".cx"), next = page.querySelector(".cx")?.dataset.skin;
  if (!next || root.dataset.skin === next) return;
  if (!skinKeeping) { root.dataset.skin = next; return; }
  // The page was asked for before the last press was kept, so it has the old one.
  const link = document.querySelector(".cx-skin-toggle[data-kept]");
  if (link) nameSwitch(link, next);
}
{
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  let keeping = Promise.resolve();
  document.addEventListener("click", e => {
    const link = e.target.closest?.(".cx-skin-toggle[data-kept]");
    if (!link || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const root = document.querySelector(".cx"), was = root.dataset.skin;
    const keep = new URL(link.href), next = keep.searchParams.get("skin");
    if (next === was) return;
    const show = () => {
      root.dataset.skin = next;
      nameSwitch(link, was);
    };
    // Named in the address, the old one would be chosen again by the next refresh.
    const here = new URL(location.href);
    if (here.searchParams.has("skin")) {
      here.searchParams.delete("skin");
      history.replaceState(history.state, "", here);
    }
    if (document.startViewTransition && !calm.matches) {
      // Another press skips the fade, which is no error.
      const fade = document.startViewTransition(show);
      for (const done of [fade.ready, fade.finished]) done.catch(() => {});
    } else show();
    // One at a time, so the last press is the one that's kept.
    skinKeeping++;
    keeping = keeping.then(() => fetch(keep, { redirect: "error" })).then(res => { if (!res.ok) throw 0; }).catch(() => location.assign(keep)).finally(() => { skinKeeping--; });
  });
}
`;
