/**
 * Progressive enhancement for live workspace updates (#647).
 * Preserves scroll position, keyboard focus, source selection, open dialogs/sheets,
 * terminal output, draft prompt text, and command history across SSE updates.
 */
export const liveScript = String.raw`
const liveRoot = document.querySelector(".cx");
const liveBanner = document.querySelector("#cx-live-status");
if (liveRoot?.dataset.live === "true" && typeof EventSource === "function") {
  let es, reconnectTimer, retryMs = 1000, refreshSeq = 0, refreshing = false, queued = false, refreshedAt = Date.now();
  function setLiveStatus(text) {
    if (liveBanner) liveBanner.textContent = text;
  }
  function updateSearchMenus(page) {
    const nextResults = page.querySelector("#cx-results");
    const curResults = document.querySelector("#cx-results");
    if (nextResults && curResults) {
      curResults.replaceChildren(...nextResults.childNodes);
      options.length = 0;
      options.push(...curResults.querySelectorAll("[role=option]"));
      if (palette.open) filter();
    }
    const nextPackLinks = page.querySelector(".cx-pack-links");
    const curPackLinks = document.querySelector(".cx-pack-links");
    if (nextPackLinks && curPackLinks) curPackLinks.replaceChildren(...nextPackLinks.childNodes);
  }
  function focusTargetKey(el) {
    if (!el || el === document.body) return null;
    if (el.id) return { id: el.id };
    if (el.tagName === "A" && el.getAttribute("href")) return { href: el.getAttribute("href") };
    return null;
  }
  function restoreFocus(key) {
    if (!key) return;
    const target = key.id
      ? document.getElementById(key.id)
      : [...document.querySelectorAll("a")].find(a => a.getAttribute("href") === key.href);
    target?.focus?.({ preventScroll: true });
  }
  function captureStreamScroll() {
    const map = new Map();
    document.querySelectorAll(".cx-stream-log[data-stream-id]").forEach(el => {
      map.set(el.dataset.streamId, {
        scrollTop: el.scrollTop,
        atBottom: el.scrollHeight - el.scrollTop - el.clientHeight < 36,
      });
    });
    return map;
  }
  function restoreStreamScroll(map) {
    document.querySelectorAll(".cx-stream-log[data-stream-id]").forEach(el => {
      const prev = map.get(el.dataset.streamId);
      if (!prev) return;
      el.scrollTop = prev.atBottom ? el.scrollHeight : prev.scrollTop;
    });
  }
  async function refreshTerminalMeta() {
    const menu = document.querySelector("#cx-complete");
    if (!menu) return;
    try {
      const compRes = await fetch("/api/complete?q=" + encodeURIComponent(prompt?.value || ""), { redirect: "error" });
      if (compRes.ok) {
        const data = await compRes.json();
        if (Array.isArray(data.completions)) {
          menu.dataset.completions = JSON.stringify(data.completions.filter(c => typeof c === "string"));
        }
      }
      const pageRes = await fetch(location.href, { redirect: "error" });
      if (pageRes.ok) {
        const page = new DOMParser().parseFromString(await pageRes.text(), "text/html");
        updateSearchMenus(page);
        updateModes(page);
      }
    } catch {}
  }
  // Something typed and not sent, or a file on its way: a refresh would throw it away, so it waits.
  function writing() {
    if (document.querySelector(".cx-drop[aria-busy]")) return true;
    const typed = [...document.querySelectorAll(".cx-actions textarea, .cx-actions input[type=text]")].some(el => el.value !== el.defaultValue);
    if (typed) setLiveStatus("Updates are waiting until you've sent what you're writing.");
    return typed;
  }
  async function refreshWorkspace() {
    if (writing()) return;
    if (refreshing) { queued = true; return; }
    refreshing = true;
    refreshedAt = Date.now();
    const seq = ++refreshSeq;
    const startedAt = location.href;
    const scrollY = window.scrollY;
    const streams = captureStreamScroll();
    const panes = capturePanes();
    const focusKey = focusTargetKey(document.activeElement);
    const keepSheet = Boolean(sheet?.open);
    try {
      const res = await fetch(location.href, { redirect: "error" });
      if (seq !== refreshSeq || location.href !== startedAt) return;
      if (res.status === 400) {
        const backHref = document.querySelector("[data-return]")?.getAttribute("href") || "/?q=packs";
        if (liveBanner) {
          liveBanner.replaceChildren();
          const msg = document.createTextNode("This record is no longer available. ");
          const link = document.createElement("a");
          link.href = backHref;
          link.textContent = "Back to list";
          liveBanner.append(msg, link);
        }
        return;
      }
      if (!res.ok) {
        setLiveStatus("Connection stale. Showing last loaded snapshot.");
        return;
      }
      const page = new DOMParser().parseFromString(await res.text(), "text/html");
      if (seq !== refreshSeq || location.href !== startedAt || writing()) return;
      const before = ridge.snapshot();
      const opened = captureOpened();
      const nextAside = page.querySelector(".cx-frame aside");
      const curAside = document.querySelector(".cx-frame aside");
      if (nextAside && curAside) curAside.replaceWith(nextAside);
      const nextMain = page.querySelector(".cx-frame main");
      const curMain = document.querySelector(".cx-frame main");
      if (keepSheet && sheet?.open) {
        const nextInspect = page.querySelector(".cx-inspect");
        const curArticle = sheet.querySelector("article");
        const nextArticle = nextInspect?.querySelector("article");
        if (curArticle && nextArticle) curArticle.replaceChildren(...nextArticle.childNodes);
        const curStep = sheet.querySelector(".cx-step");
        const nextStep = page.querySelector(".cx-step");
        if (curStep && nextStep) curStep.replaceChildren(...nextStep.childNodes);
        const curList = document.querySelector(".cx-inspect")?.firstElementChild;
        if (curList && nextInspect?.firstElementChild) curList.replaceWith(nextInspect.firstElementChild);
      } else if (nextMain && curMain && !curMain.querySelector(".cx-app")) {
        // A page the pack draws itself keeps what's on it: it asks for what's new when it wants to.
        curMain.replaceWith(nextMain);
        syncPackApps();
      }
      updateSearchMenus(page);
      updateModes(page);
      setLiveStatus("");
      restoreStreamScroll(streams);
      restoreOpened(opened);
      restorePanes(panes);
      showCurrentTab();
      ridge.update(before);
      window.scrollTo({ top: scrollY, behavior: "instant" });
      if (!palette.open && !help.open && !keepSheet) restoreFocus(focusKey);
    } catch {
      setLiveStatus("Reconnecting to live updates…");
    } finally {
      refreshing = false;
      if (queued) { queued = false; refreshWorkspace(); }
    }
  }
  // A page that changes by the minute looks again by itself, but not while it's out of sight.
  setInterval(() => {
    const every = Number(document.querySelector(".cx-frame main")?.dataset.every);
    if (every && !document.hidden && Date.now() - refreshedAt >= every * 1000) refreshWorkspace();
  }, 1000);
  function connect() {
    es?.close();
    ridge.sync("connecting");
    es = new EventSource("/api/events");
    es.addEventListener("open", () => { retryMs = 1000; ridge.sync("connected"); setLiveStatus(""); });
    es.addEventListener("update", () => {
      if (prompt) refreshTerminalMeta();
      else refreshWorkspace();
    });
    es.addEventListener("error", () => {
      ridge.sync("offline");
      es.close();
      setLiveStatus("Disconnected from live updates. Reconnecting…");
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connect, retryMs);
      retryMs = Math.min(15000, retryMs * 2);
    });
  }
  window.addEventListener("pagehide", () => { clearTimeout(reconnectTimer); es?.close(); });
  connect();
}
`;
