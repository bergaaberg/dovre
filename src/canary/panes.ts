/**
 * Where the list and the record beside it are scrolled to, kept while the page around them is
 * swapped (style/panes.ts lets each scroll on its own). Shared by live updates and navigation.
 */
export const panesScript = String.raw`
const recordOf = href => new URL(href, location.href).searchParams.get("q");
function capturePanes() {
  const inspect = document.querySelector(".cx-inspect");
  if (!inspect) return null;
  const current = inspect.querySelector("a[aria-current]");
  return {
    list: inspect.firstElementChild.scrollTop,
    detail: inspect.querySelector(":scope > article")?.scrollTop ?? 0,
    record: current ? recordOf(current.href) : null,
  };
}
// The open record's row, brought into the list's view when it isn't in it.
function showCurrentRow() {
  const list = document.querySelector(".cx-inspect")?.firstElementChild;
  const row = list?.querySelector("a[aria-current]");
  if (!row || getComputedStyle(list).overflowY !== "auto") return;
  const box = list.getBoundingClientRect(), at = row.getBoundingClientRect();
  if (at.top >= box.top && at.bottom <= box.bottom) return;
  list.scrollTop += at.top - box.top - (box.height - at.height) / 2;
}
function restorePanes(before) {
  if (!before) return;
  const inspect = document.querySelector(".cx-inspect");
  if (!inspect) return;
  inspect.firstElementChild.scrollTop = before.list;
  const current = inspect.querySelector("a[aria-current]");
  const article = inspect.querySelector(":scope > article");
  // Another record is read from its top.
  if (article && current && recordOf(current.href) === before.record) article.scrollTop = before.detail;
}
// Back on the list, the record just left is where the eye was.
function showLeftRecord(before) {
  if (!before?.record || document.querySelector(".cx-inspect")) return false;
  const row = [...document.querySelectorAll(".cx-frame main a[href]")].find(a => recordOf(a.href) === before.record);
  row?.scrollIntoView({ block: "center", behavior: "instant" });
  return Boolean(row);
}
// On a phone the tabs are one row that scrolls sideways: the open one starts in view.
function showCurrentTab() {
  for (const tab of document.querySelectorAll('.cx-tabs-bar [aria-current="page"]')) {
    const bar = tab.closest(".cx-tabs-bar");
    const box = bar.getBoundingClientRect(), at = tab.getBoundingClientRect();
    if (at.left < box.left || at.right > box.right) bar.scrollLeft += at.left - box.left - (box.width - at.width) / 2;
  }
}
// What was opened to act on: the menu, and the question asked about one action.
const openedKey = el => el.closest("form")?.elements.actionId?.value ?? "menu";
const captureOpened = () => new Set([...document.querySelectorAll(".cx-rex details[open]")].map(openedKey));
function restoreOpened(keys) {
  document.querySelectorAll(".cx-rex details").forEach(el => { if (keys.has(openedKey(el))) el.open = true; });
}
// A question that opens under the edge of what scrolls is brought into view; one put back by a live update isn't.
document.addEventListener("click", e => {
  const asked = e.target.closest?.(".cx-rex summary")?.parentElement;
  if (asked) requestAnimationFrame(() => { if (asked.open) asked.scrollIntoView({ block: "nearest", behavior: "instant" }); });
});
if (!prompt) { showCurrentRow(); showCurrentTab(); }
`;
