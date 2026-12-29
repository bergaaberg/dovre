/**
 * Progressive partial swaps for desktop Workspace navigation and POST /act (#674).
 * Preserves scroll position on inspector selection, stepping, and confirmed actions,
 * and falls back cleanly to full-page navigation when fetch or parsing fails.
 */
export const partialNavScript = String.raw`
if (!prompt) {
  let navController;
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
    if (!map || !map.size) return;
    document.querySelectorAll(".cx-stream-log[data-stream-id]").forEach(el => {
      const prev = map.get(el.dataset.streamId);
      if (!prev) return;
      el.scrollTop = prev.atBottom ? el.scrollHeight : prev.scrollTop;
    });
  }
  function syncSearchMenus(page) {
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
    const nextRepos = page.querySelector(".cx-jump-repos");
    const curRepos = document.querySelector(".cx-jump-repos");
    if (nextRepos && curRepos) curRepos.replaceChildren(...nextRepos.childNodes);
  }
  async function swapPage(url, opts) {
    navController?.abort();
    // Its own: a press after this one ends it, and must not have it load its page after all.
    const mine = navController = new AbortController();
    const root = document.querySelector(".cx");
    root.dataset.going = "";
    const scrollY = window.scrollY;
    const streams = captureStreamScroll();
    const panes = capturePanes();
    const method = opts.method || "GET";
    try {
      const fetchOpts = { method, redirect: "follow", signal: mine.signal };
      if (opts.body) {
        fetchOpts.body = opts.body;
        fetchOpts.headers = { "Content-Type": "application/x-www-form-urlencoded" };
      }
      const res = await fetch(url, fetchOpts);
      const html = await res.text();
      if (mine.signal.aborted) return;
      if (!res.ok) { location.assign(res.url || url); return; }
      const page = new DOMParser().parseFromString(html, "text/html");
      // A sign-in on another site: straight there, not through a page that can't be swapped in.
      const leave = opts.body && page.querySelector("a[data-leave]");
      if (leave) { location.assign(leave.href); return; }
      const nextMain = page.querySelector(".cx-frame main");
      const curMain = document.querySelector(".cx-frame main");
      if (!nextMain || !curMain) { location.assign(res.url || url); return; }
      const nextAside = page.querySelector(".cx-frame aside");
      const curAside = document.querySelector(".cx-frame aside");
      if (nextAside && curAside) curAside.replaceWith(nextAside);
      const before = method === "POST" ? ridge.snapshot() : null;
      // After a press on its page, what a pack draws itself stays too.
      if (method !== "POST" || !keepPackApp(curMain, nextMain)) curMain.replaceWith(nextMain);
      mountCanarySurfaces(document);
      syncPackApps();
      const nextSkin = page.querySelector(".cx-skin-toggle");
      const curSkin = document.querySelector(".cx-skin-toggle");
      if (nextSkin && curSkin) curSkin.replaceWith(nextSkin);
      syncSkin(page);
      syncSearchMenus(page);
      updateModes(page);
      document.title = page.title;
      const finalUrl = res.url || url;
      if (opts.push) history.pushState({ canaryUrl: finalUrl }, "", finalUrl);
      else if (method === "POST") history.replaceState({ canaryUrl: finalUrl }, "", finalUrl);
      // A write that was refused gives back what was written.
      if (opts.body && new URL(finalUrl, location.href).searchParams.get("act") === "err") {
        const form = [...document.querySelectorAll('form[action="/act"]')].find(f => f.elements.actionId?.value === opts.body.get("actionId"));
        form?.querySelectorAll("textarea, select, input:not([type=hidden])").forEach(el => {
          if (el.type === "checkbox") el.checked = opts.body.has(el.name);
          else el.value = opts.body.get(el.name) ?? "";
        });
      }
      restoreStreamScroll(streams);
      if (before) ridge.update(before, opts.body, res);
      restorePanes(panes);
      showCurrentRow();
      showCurrentTab();
      if (!opts.preserveScroll || !showLeftRecord(panes)) window.scrollTo({ top: opts.preserveScroll ? scrollY : 0, behavior: "instant" });
      // The clicked row went with the old page: space and the arrow keys now scroll the record.
      if (method === "GET") document.querySelector("#cx-record")?.focus({ preventScroll: true });
    } catch {
      if (!mine.signal.aborted) location.assign(url);
    } finally {
      if (navController === mine) delete root.dataset.going;
    }
  }
  document.addEventListener("click", e => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (mobile.matches) return;
    const link = e.target.closest("a[href]");
    if (!link || link.target || link.hasAttribute("download")) return;
    if (link.matches('[data-mode], .cx-skin-toggle') || link.closest('nav[aria-label="Mode"]')) return;
    const isScoped = link.matches("[data-step], [data-return], .cx-card") ||
      Boolean(link.closest(".cx-inspect, .cx-frame aside, .cx-table, .cx-rows, .cx-tabs-bar"));
    if (!isScoped) return;
    let parsed;
    try { parsed = new URL(link.href, location.href); } catch { return; }
    if (parsed.origin !== location.origin || parsed.pathname !== "/") return;
    if (parsed.searchParams.get("mode") === "terminal") return;
    e.preventDefault();
    const preserveScroll = link.matches("[data-step], [data-return]") || Boolean(link.closest(".cx-inspect"));
    void swapPage(parsed.href, { preserveScroll, push: true });
  });
  document.addEventListener("submit", e => {
    const form = e.target.closest('form[action="/act"], form[action="/rex"], form[action="/checkout"]');
    if (!form || e.defaultPrevented) return;
    e.preventDefault();
    // Pressed again before the first press has its answer: once is enough.
    if (form.dataset.sending) return;
    form.dataset.sending = "1";
    form.setAttribute("aria-busy", "true");
    const params = new URLSearchParams();
    for (const [k, v] of new FormData(form)) {
      if (typeof v === "string") params.append(k, v);
    }
    const submitter = e.submitter;
    if (submitter && submitter.name) params.append(submitter.name, submitter.value);
    void swapPage(form.action, { method: "POST", body: params, preserveScroll: true, push: false }).finally(() => {
      delete form.dataset.sending;
      form.removeAttribute("aria-busy");
    });
  });
  window.addEventListener("popstate", () => {
    if (mobile.matches) return;
    void swapPage(location.href, { preserveScroll: true, push: false });
  });
}
`;
