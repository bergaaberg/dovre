/** Progressive enhancement for the read-only prompt. The server and Rust/Wasm engine
 * resolve every command, generate completions, and return structured errors. Only
 * successful validated commands go into per-tab history. */
export const terminalScript = String.raw`
if (prompt) {
  const log = document.querySelector("#cx-log");
  const message = document.querySelector("#cx-message");
  const menu = document.querySelector("#cx-complete");
  const form = prompt.form;
  let completions = [];
  try {
    const parsed = JSON.parse(menu.dataset.completions || "[]");
    if (Array.isArray(parsed)) completions = parsed.filter(c => typeof c === "string");
  } catch {}
  function validHistoryEntry(cmd) {
    return typeof cmd === "string" && cmd.length > 0 && cmd.length <= 256 && !/[\r\n]/.test(cmd);
  }
  const historyKey = "dovre.canary.commands";
  let previous = [], pos, draft = "", busy = false, chosen = 0, completeReq = 0;
  try {
    const saved = JSON.parse(sessionStorage.getItem(historyKey) || "[]");
    if (Array.isArray(saved)) previous = saved.filter(validHistoryEntry).slice(-30);
  } catch {}
  function remember(cmd) {
    if (validHistoryEntry(cmd) && cmd !== previous.at(-1)) {
      previous = [...previous, cmd].slice(-30);
      try { sessionStorage.setItem(historyKey, JSON.stringify(previous)); } catch {}
    }
    pos = previous.length;
    draft = "";
  }
  remember(form.dataset.command);
  prompt.removeAttribute("list");
  prompt.setAttribute("role", "combobox");
  prompt.setAttribute("aria-controls", menu.id);
  prompt.setAttribute("aria-autocomplete", "list");
  function hide() {
    menu.hidden = true;
    menu.replaceChildren();
    prompt.removeAttribute("aria-activedescendant");
    prompt.setAttribute("aria-expanded", "false");
  }
  hide();
  function choose(i) {
    const rows = [...menu.children];
    chosen = (i + rows.length) % rows.length;
    rows.forEach((row,n) => row.setAttribute("aria-selected", String(n === chosen)));
    prompt.setAttribute("aria-activedescendant", rows[chosen].id);
    rows[chosen].scrollIntoView({block:"nearest"});
  }
  function fill(cmd) {
    prompt.value = (/^dovre\s/.test(prompt.value.trimStart()) ? "dovre " : "") + cmd;
    hide();
    prompt.focus();
  }
  function showHits(hits) {
    menu.replaceChildren();
    if (!hits.length) { hide(); return false; }
    if (hits.length === 1) { fill(hits[0]); return true; }
    hits.forEach((cmd, i) => {
      const row = document.createElement("div");
      row.id = "cx-completion-" + i;
      row.setAttribute("role", "option");
      row.textContent = cmd;
      row.onmousedown = e => e.preventDefault();
      row.onclick = () => fill(cmd);
      menu.append(row);
    });
    menu.hidden = false;
    prompt.setAttribute("aria-expanded", "true");
    choose(0);
    return true;
  }
  function complete() {
    const raw = prompt.value;
    const prefix = raw.trimStart().replace(/^dovre\s+/, "").replace(/\s+/g, " ");
    const seq = ++completeReq;
    const localHits = completions.filter(c => c.startsWith(prefix) && c !== prefix);
    if (localHits.length) showHits(localHits);
    fetch("/api/complete?q=" + encodeURIComponent(raw), { redirect: "error" })
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (seq !== completeReq || !data || !Array.isArray(data.completions)) return;
        const hits = data.completions.filter(c => typeof c === "string");
        if (hits.length) showHits(hits);
      })
      .catch(() => {});
    return true;
  }

  function clear() {
    log.replaceChildren();
    message.textContent = prompt.value = "";
    pos = previous.length;
    hide();
    prompt.focus();
  }
  async function run(url, { restore = false, focus = true } = {}) {
    if (busy) {
      if (restore) location.reload();
      return;
    }
    busy = true;
    hide();
    message.textContent = "";
    prompt.readOnly = true;
    form.setAttribute("aria-busy", "true");
    try {
      const response = await fetch(url, {redirect:"error"});
      const text = await response.text();
      const page = new DOMParser().parseFromString(text, "text/html");
      if (!response.ok) {
        const alertText = page.querySelector('#cx-log [role="alert"]')?.textContent?.trim();
        message.textContent = alertText || (response.status === 400 ? "Unknown command. Try help or packs <name> list --limit 5 (1-100)." : "Command unavailable. Check your session.");
        return;
      }
      const output = page.querySelector(".cx-output");
      const cmd = output?.dataset.command;
      if (!validHistoryEntry(cmd)) throw Error("Unexpected response");
      const target = new URL(url, location.href);
      target.searchParams.set("q", cmd);
      if (!restore) history.pushState(null, "", target);
      document.title = page.title;
      updateModes(page);
      log.querySelector(".cx-step")?.remove();
      log.append(output);
      while (log.children.length > 30) log.firstElementChild.remove();
      log.scrollTop = output.offsetTop - log.offsetTop;
      form.dataset.command = cmd;
      remember(cmd);
      prompt.value = "";
    } catch {
      message.textContent = "Could not load the result. Try again.";
    } finally {
      busy = false;
      prompt.readOnly = false;
      form.removeAttribute("aria-busy");
      if (!palette.open && !help.open) (focus ? prompt : log).focus({preventScroll:true});
    }
  }
  window.addEventListener("popstate", () => run(location.href, { restore: true }));
  document.addEventListener("click", e => {
    const a = e.target.closest("a:not(.cx-skin-toggle)");
    if (!a || e.defaultPrevented || e.button || e.altKey || e.metaKey || e.shiftKey || e.ctrlKey) return;
    const url = new URL(a.href);
    if (url.origin !== location.origin || url.pathname !== "/" || url.searchParams.get("mode") !== "terminal") return;
    e.preventDefault();
    if (palette.open) palette.close();
    run(url, { focus: !a.closest(".cx-step") });
  });
  form.addEventListener("submit", e => {
    e.preventDefault();
    const value = prompt.value.trim();
    if (!value || busy) return;
    if (value === "clear") return clear();
    if (/^[0-9]+$/.test(value)) {
      const a = log.lastElementChild?.querySelector('[data-number="' + value + '"]');
      if (a) a.click();
      else message.textContent = "Choose a number from the latest result.";
      return;
    }
    const url = new URL("/", location.href);
    url.searchParams.set("mode", "terminal");
    url.searchParams.set("q", value);
    run(url);
  });
  prompt.addEventListener("input", () => {
    completeReq++;
    hide();
    message.textContent = "";
    pos = previous.length;
  });
  prompt.addEventListener("blur", hide);
  prompt.addEventListener("keydown", e => {
    if (e.isComposing || e.altKey || e.metaKey || e.shiftKey || busy) return;
    if (e.ctrlKey) {
      if (e.key === "l") { e.preventDefault(); clear(); }
      if (e.key === "u") { e.preventDefault(); hide(); prompt.value = message.textContent = ""; pos = previous.length; }
      return;
    }
    if (!menu.hidden) {
      if (e.key === "Escape") { e.preventDefault(); hide(); }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); choose(chosen + (e.key === "ArrowDown" ? 1 : -1)); }
      if (e.key === "Tab" || e.key === "Enter") { e.preventDefault(); fill(menu.children[chosen].textContent); }
      return;
    }
    if (e.key === "Tab" && prompt.value.trim() && complete()) e.preventDefault();
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    if (pos === previous.length) draft = prompt.value;
    pos = Math.max(0, Math.min(previous.length, pos + (e.key === "ArrowUp" ? -1 : 1)));
    prompt.value = previous[pos] ?? draft;
  });
}
`;
