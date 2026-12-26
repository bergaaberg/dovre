import { terminalScript } from "./terminal.ts";

/** Match Dovre's g h, g a, g p, g d and g t. Keep the palette and the keys on one map. */
export const jumps = new Map([
  ["now", "h"], ["today", "y"], ["packs", "x"], ["packs agents", "a"],
  ["packs prs", "p"], ["packs deploys", "d"], ["packs tasks", "t"],
]);

/** External script. All destinations are server-rendered links from the read-only catalog. */
export const navigation = String.raw`
const palette = document.querySelector("#cx-jump");
const help = document.querySelector("#cx-keys");
const query = palette.querySelector("input");
const options = [...palette.querySelectorAll("[role=option]")];
const prompt = document.querySelector("#cx-command");
const switchMode = document.querySelector('nav[aria-label="Mode"] a:not([aria-current])');
const single = help.querySelector("input");
const hint = document.querySelector("#cx-prefix");
const mobile = matchMedia("(max-width: 760px)");
const sheet = document.querySelector("#cx-sheet");
const packLinks = palette.querySelector(".cx-pack-links");
let matches = [], selected, timer;

function select(row) {
  selected?.setAttribute("aria-selected", "false");
  selected = row;
  if (!row) return query.removeAttribute("aria-activedescendant");
  row.setAttribute("aria-selected", "true");
  query.setAttribute("aria-activedescendant", row.id);
  row.scrollIntoView({block:"nearest"});
}
function filter() {
  const browse = palette.hasAttribute("data-browse") && !query.value.trim();
  packLinks.hidden = !browse;
  document.querySelector("#cx-results").hidden = browse;
  if (browse) {
    matches = [];
    select(null);
    palette.querySelector("[role=status]").hidden = true;
    return;
  }
  const terms = query.value.toLowerCase().trim().split(/\s+/);
  matches = options.filter(row => {
    const text = row.textContent.toLowerCase();
    row.hidden = !terms.every(term => text.includes(term));
    return !row.hidden;
  });
  palette.querySelector("[role=status]").hidden = matches.length !== 0;
  select(matches[0]);
}
function openJump(browse = false) {
  palette.toggleAttribute("data-browse", browse);
  query.value = "";
  query.autofocus = !browse;
  palette.querySelector("button").autofocus = browse;
  palette.showModal();
  filter();
  if (!browse) query.focus();
}
document.querySelector("#cx-switch").onclick = () => openJump(true);
query.addEventListener("input", filter);
query.addEventListener("keydown", e => {
  if (e.isComposing || e.altKey || e.metaKey || e.ctrlKey) return;
  if (e.key === "Enter") { e.preventDefault(); selected?.click(); }
  if (matches.length && ["ArrowDown", "ArrowUp"].includes(e.key)) {
    e.preventDefault();
    const i = matches.indexOf(selected) + (e.key === "ArrowDown" ? 1 : -1);
    select(matches[(i + matches.length) % matches.length]);
  }
});
for (const box of [help, palette]) {
  box.querySelector("button").onclick = () => box.close();
  box.addEventListener("click", e => { if (e.target === box) box.close(); });
}
document.querySelector("#cx-find").onclick = () => openJump();
document.querySelector("#cx-shortcuts").onclick = () => help.showModal();
try { single.checked = localStorage.getItem("dovre.canary.keys") !== "off"; } catch {}
single.onchange = () => {
  try { localStorage.setItem("dovre.canary.keys", single.checked ? "on" : "off"); } catch {}
};

function updateModes(page) {
  const selector = 'nav[aria-label="Mode"] a, [data-mode]';
  const links = page.querySelectorAll(selector);
  document.querySelectorAll(selector).forEach((a,i) => a.href = links[i].getAttribute("href"));
}

${terminalScript}

// Move the existing inspector into the top layer on phones. Keep a single copy of
// the record and its navigation, including when rotating or resizing a window.
if (sheet) {
  const inspector = document.querySelector(".cx-inspect");
  const article = inspector.querySelector("article");
  const controls = document.querySelector(".cx-step");
  let pending;
  function close() {
    pending?.abort();
    location.replace(controls.querySelector("[data-return]").href);
  }
  async function advance(step) {
    if (pending) return;
    const url = step.href;
    pending = new AbortController();
    sheet.setAttribute("aria-busy", "true");
    try {
      const res = await fetch(url, {redirect:"error", signal:pending.signal});
      if (!res.ok) throw Error("Record unavailable");
      const page = new DOMParser().parseFromString(await res.text(), "text/html");
      if (pending.signal.aborted) return;
      // Keep the dialog open and reuse the server's order, return target and mode links.
      const next = page.querySelector(".cx-inspect");
      article.replaceChildren(...next.querySelector("article").childNodes);
      controls.replaceChildren(...page.querySelector(".cx-step").childNodes);
      inspector.firstElementChild.replaceWith(next.firstElementChild);
      document.querySelector(".cx-frame aside").replaceWith(page.querySelector(".cx-frame aside"));
      updateModes(page);
      document.title = page.title;
      history.replaceState(null, "", url);
      sheet.scrollTop = 0;
      inspector.querySelector("[aria-current]")?.scrollIntoView({block:"center"});
      sheet.querySelector("button").focus({preventScroll:true});
    } catch {
      if (!pending.signal.aborted) location.replace(url);
    } finally {
      pending = null;
      sheet.removeAttribute("aria-busy");
    }
  }
  const adapt = () => {
    if (mobile.matches) {
      sheet.firstElementChild.append(article, controls);
      inspector.querySelector("[aria-current]")?.scrollIntoView({block:"center"});
      sheet.showModal();
    } else if (sheet.open) {
      pending?.abort();
      sheet.close();
      inspector.before(controls);
      inspector.append(article);
    }
  };
  sheet.querySelector("button").onclick = close;
  sheet.addEventListener("cancel", e => { e.preventDefault(); close(); });
  sheet.addEventListener("click", e => {
    if (e.target === sheet) close();
    const step = e.target.closest("[data-step], [data-return]");
    if (step && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      if (step.hasAttribute("data-return")) close();
      else advance(step);
    }
  });
  mobile.addEventListener("change", adapt);
  adapt();
}
for (const box of [palette, sheet].filter(Boolean)) {
  let start;
  box.addEventListener("touchstart", e => {
    start = mobile.matches && e.touches.length === 1 && box.scrollTop === 0 &&
      !e.target.closest("input, button, a, #cx-results") ? e.touches[0] : null;
  }, {passive:true});
  box.addEventListener("touchend", e => {
    const end = e.changedTouches[0];
    if (start && end.clientY - start.clientY > 64 && Math.abs(end.clientX - start.clientX) < 48) box.querySelector("button").click();
    start = null;
  }, {passive:true});
}

function reset() {
  clearTimeout(timer);
  hint.hidden = true;
}
window.addEventListener("blur", reset);
document.addEventListener("focusin", reset);
document.addEventListener("keydown", e => {
  if (e.defaultPrevented || e.isComposing || e.altKey || e.getModifierState("AltGraph") || palette.open || help.open) return;
  const key = e.key;
  if (e.metaKey || e.ctrlKey) {
    if (!e.shiftKey && key.toLowerCase() === "k") { e.preventDefault(); openJump(); }
    if (!e.shiftKey && e.ctrlKey && !e.metaKey && key === ".") { e.preventDefault(); switchMode.click(); }
    return;
  }
  if (e.target.closest("input, textarea, select, [contenteditable]")) {
    if (key === "Escape") e.target.blur();
    return;
  }
  if (key === "Shift" || (!single.checked && key !== "Escape")) return;
  const going = !hint.hidden;
  reset();
  if (going) {
    const dest = options.find(row => row.dataset.jump === key);
    if (dest) { e.preventDefault(); dest.click(); }
    return;
  }
  if (key === "Escape" || key === "[" || key === "]" || key === "J" || key === "K") {
    const selector = key === "Escape" ? "[data-return]" : key === "[" || key === "K" ? '[data-step="-1"]' : '[data-step="1"]';
    const target = document.querySelector(selector);
    if (target) { e.preventDefault(); target.click(); }
  } else if (key === "g") {
    e.preventDefault();
    hint.hidden = false;
    timer = setTimeout(reset, 1800);
  } else if (key === "?") {
    e.preventDefault(); help.showModal();
  } else if (key === "/") {
    e.preventDefault();
    if (prompt) prompt.focus(); else openJump();
  } else if (key === "j" || key === "k") {
    const scope = prompt ? "#cx-log .cx-output:last-child a, .cx-prompt nav a" : "main a";
    const rows = [...document.querySelectorAll(scope)].filter(a => a.getClientRects().length && !a.closest(".cx-hero, .cx-step"));
    if (!rows.length) return;
    e.preventDefault();
    const focused = rows.indexOf(document.activeElement);
    const index = focused < 0 ? rows.findIndex(row => row.matches('.cx-inspect [aria-current="page"]')) : focused;
    const next = index === -1 ? (key === "j" ? 0 : rows.length - 1) : index + (key === "j" ? 1 : -1);
    rows[Math.max(0, Math.min(rows.length - 1, next))].focus();
  }
});
`;
