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
const historyKey = "dovre.canary.commands";
let matches = [], selected, timer;
let previous = [], draft = "";

function select(row) {
  selected?.setAttribute("aria-selected", "false");
  selected = row;
  if (!row) return query.removeAttribute("aria-activedescendant");
  row.setAttribute("aria-selected", "true");
  query.setAttribute("aria-activedescendant", row.id);
  row.scrollIntoView({block:"nearest"});
}
function filter() {
  const terms = query.value.toLowerCase().trim().split(/\s+/);
  matches = options.filter(row => {
    const text = row.textContent.toLowerCase();
    row.hidden = !terms.every(term => text.includes(term));
    return !row.hidden;
  });
  palette.querySelector("[role=status]").hidden = matches.length !== 0;
  select(matches[0]);
}
function openJump() {
  query.value = "";
  palette.showModal();
  filter();
  query.focus();
}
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
document.querySelector("#cx-find").onclick = openJump;
document.querySelector("#cx-shortcuts").onclick = () => help.showModal();
try { single.checked = localStorage.getItem("dovre.canary.keys") !== "off"; } catch {}
single.onchange = () => {
  try { localStorage.setItem("dovre.canary.keys", single.checked ? "on" : "off"); } catch {}
};

if (prompt) {
  // Only recall successful catalog commands, never raw prompt input or failed commands.
  const allowed = options.map(o => o.dataset.command);
  try {
    const saved = JSON.parse(sessionStorage.getItem(historyKey) || "[]");
    if (Array.isArray(saved)) previous = saved.filter(x => allowed.includes(x)).slice(-30);
    const current = prompt.form.dataset.command;
    if (allowed.includes(current) && current !== previous.at(-1)) {
      previous.push(current);
      sessionStorage.setItem(historyKey, JSON.stringify(previous.slice(-30)));
    }
  } catch {}
  let pos = previous.length;
  prompt.removeAttribute("list");
  prompt.addEventListener("keydown", e => {
    if (e.isComposing || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (e.key === "Tab" && prompt.value.trim()) {
      const prefix = prompt.value.trimStart().replace(/^dovre\s+/, "");
      const hits = allowed.filter(c => c.startsWith(prefix));
      if (hits.length === 1 && hits[0] !== prefix) {
        e.preventDefault();
        prompt.value = (prompt.value.trimStart().startsWith("dovre ") ? "dovre " : "") + hits[0];
      }
    }
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    if (pos === previous.length) draft = prompt.value;
    pos = Math.max(0, Math.min(previous.length, pos + (e.key === "ArrowUp" ? -1 : 1)));
    prompt.value = previous[pos] ?? draft;
  });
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
    const rows = [...document.querySelectorAll("main a")].filter(a => a.getClientRects().length && !a.closest(".cx-hero, .cx-step"));
    if (!rows.length) return;
    e.preventDefault();
    const focused = rows.indexOf(document.activeElement);
    const index = focused < 0 ? rows.findIndex(row => row.matches('.cx-inspect [aria-current="page"]')) : focused;
    const next = index === -1 ? (key === "j" ? 0 : rows.length - 1) : index + (key === "j" ? 1 : -1);
    rows[Math.max(0, Math.min(rows.length - 1, next))].focus();
  }
});
`;
