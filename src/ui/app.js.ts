/**
 * The one script: plain JS, no build, no dependency, served as
 * /assets/app.<hash>.js under CSP `script-src 'self'`. Every feature is an enhancement: each
 * page works the same without it. It never writes markup from strings: text goes in with
 * textContent, and a live refresh moves nodes from a page this app served.
 */
import { hashOf } from "./style.ts";
import { ON_JS } from "./on.js.ts";

/**
 * Hint labels the way Vimium makes them: all the same length, the shortest that gives every
 * target its own, the first letter varying fastest so the first key narrows evenly. Plain JS, put
 * at the top of SCRIPT; on its own so test/keys.test.ts can run it.
 */
export const HINT_LABELS_JS = String.raw`
function hintLabels(n, chars) {
  let len = 1;
  while (Math.pow(chars.length, len) < n) len++;
  const out = [];
  for (let i = 0; i < n; i++) {
    let label = "";
    for (let k = 0, x = i; k < len; k++, x = Math.floor(x / chars.length)) label += chars[x % chars.length];
    out.push(label);
  }
  return out;
}
`;

/** g <letter>: the section it goes to. The server leaves out letters whose page isn't on here (u-go-off). */
export const GO_KEYS: Record<string, string> = { h: "/", d: "/deploys", a: "/agents", p: "/prs", m: "/movement", w: "/worktrees", n: "/agents/new", c: "/issues/new", t: "/todo", r: "/bug" };

export const SCRIPT = HINT_LABELS_JS + ON_JS + String.raw`
const typing = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
// The phone's keyboard is up: a field has the focus and what's visible shrank well below the
// tallest it's been in this orientation. The tab bar and docks step aside only then (style.ts html.kb).
let tallest = 0;
function kbCheck() {
  const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  tallest = Math.max(tallest, h);
  document.documentElement.classList.toggle("kb", typing(document.activeElement) && h < tallest * 0.8);
}
window.addEventListener("orientationchange", () => { tallest = 0; setTimeout(kbCheck, 300); });
(window.visualViewport || window).addEventListener("resize", kbCheck);
document.addEventListener("focusin", () => setTimeout(kbCheck, 250));
document.addEventListener("focusout", () => setTimeout(kbCheck, 50));
kbCheck();
// Inside a dock (a frame of a /…/dock page on another of this app's pages).
const framed = window.top !== window;

// ── Links to other sites, in the default browser (Settings → Layout, src/open-link.ts): in the
// installed app's window only, a link off this app goes to the server, which hands it to the
// system's opener. If the server won't, it opens the way it would have. ──
const toDefault = document.querySelector('meta[name="u-links"]')?.content === "default" && matchMedia("(display-mode: standalone), (display-mode: window-controls-overlay), (display-mode: minimal-ui)").matches;
function offSite(href) {
  try {
    const u = new URL(href, location.href);
    return (u.protocol === "http:" || u.protocol === "https:") && u.origin !== location.origin ? u.href : null;
  } catch { return null; }
}
function openNew(href) {
  const out = toDefault && offSite(href);
  if (!out) { window.open(href, "_blank", "noopener"); return; }
  fetch("/open-link", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: out }) })
    .then((r) => { if (!r.ok) throw new Error(String(r.status)); })
    .catch(() => window.open(out, "_blank", "noopener"));
}
function linkOut(e) {
  if (!toDefault || e.defaultPrevented || (e.type === "click" ? e.button !== 0 : e.button !== 1)) return;
  const a = e.target.closest?.("a[href]");
  if (!a || a.hasAttribute("download")) return;
  const href = offSite(typeof a.href === "string" ? a.href : a.getAttribute("href"));
  if (!href) return;
  e.preventDefault();
  e.stopPropagation();
  openNew(href);
}
document.addEventListener("click", linkOut, true);
document.addEventListener("auxclick", linkOut, true);
// A dock's page has no frame of its own to say light or dark: it takes its page's (Settings → Layout).
// One drawn with Look as it is now hands that to its page first.
if (framed) try {
  const top = window.parent.document.documentElement;
  const now = document.documentElement.dataset.look;
  if (now) for (const [k, v] of Object.entries(JSON.parse(now))) { if (v) top.setAttribute("data-" + k, v); else top.removeAttribute("data-" + k); }
  for (const a of ["data-theme", "data-accent", "data-font"]) { const v = top.getAttribute(a); if (v) document.documentElement.setAttribute(a, v); }
} catch {}

// ── Times marked data-at="<ms>" say how long ago, kept current each minute ──
function since(at) {
  const min = Math.max(0, Math.round((Date.now() - at) / 60000));
  if (min < 1) return "now";
  if (min < 60) return min + " min";
  if (min < 48 * 60) return Math.round(min / 60) + " h";
  return Math.round(min / (24 * 60)) + " d";
}
function tick(root) {
  for (const el of root.querySelectorAll("[data-at]")) {
    const at = Number(el.dataset.at);
    if (!Number.isFinite(at)) continue;
    const text = since(at);
    el.textContent = "ago" in el.dataset && text !== "now" ? text + " ago" : text;
  }
}

// ── A row of tabs too wide for the page scrolls sideways; the current tab starts in view ──
for (const nav of document.querySelectorAll("nav.tabs")) {
  const cur = nav.querySelector("[aria-current]");
  if (!cur || nav.scrollWidth <= nav.clientWidth) continue;
  const left = cur.getBoundingClientRect().left - nav.getBoundingClientRect().left;
  if (left + cur.offsetWidth > nav.clientWidth) nav.scrollLeft = left - 24;
}

// ── Today's feed ends above the docks at the bottom right: until it sticks to the top, it's only as
//    tall as the room under it. Looked up each time: a live swap replaces it. ──
function fitFeed() {
  const feed = document.querySelector(".feed");
  if (!feed || !document.querySelector(".docks")) return;
  if (getComputedStyle(feed).position !== "sticky") return void feed.style.removeProperty("max-height");
  feed.style.maxHeight = Math.max(240, innerHeight - Math.max(14, feed.getBoundingClientRect().top) - 70) + "px";
}
let feedQueued = false;
const fitFeedLater = () => feedQueued || ((feedQueued = true), requestAnimationFrame(() => ((feedQueued = false), fitFeed())));
addEventListener("scroll", fitFeedLater, { passive: true });
addEventListener("resize", fitFeedLater);

// ── A copy button beside anything marked data-copy (its value, or its text) ──
function copyButtons(root) {
  for (const el of root.querySelectorAll("[data-copy]")) {
    if (el.nextElementSibling?.classList.contains("copy")) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "copy";
    button.textContent = "Copy";
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(el.dataset.copy || el.textContent.trim());
        button.textContent = "Copied";
      } catch {
        button.textContent = "Couldn't copy";
      }
      setTimeout(() => (button.textContent = "Copy"), 1500);
    });
    el.after(button);
  }
}

// ── A PR's files: "Viewed" is remembered in this browser (by commit and path), and folds the file ──
const VIEWED = "u-viewed";
function viewedSet() {
  try { return new Set(JSON.parse(localStorage.getItem(VIEWED) || "[]")); } catch { return new Set(); }
}
function viewedBoxes(root) {
  const seen = viewedSet();
  for (const box of root.querySelectorAll("input.viewed[data-key]")) {
    if (box.dataset.wired) continue;
    box.dataset.wired = "1";
    if (seen.has(box.dataset.key)) {
      box.checked = true;
      box.closest("details")?.removeAttribute("open");
    }
    box.addEventListener("click", (e) => e.stopPropagation());
    box.addEventListener("change", () => {
      const s = viewedSet();
      if (box.checked) s.add(box.dataset.key); else s.delete(box.dataset.key);
      try { localStorage.setItem(VIEWED, JSON.stringify([...s].slice(-2000))); } catch {}
      treeSeen(document);
      if (!box.checked) return;
      const file = box.closest("details");
      file?.removeAttribute("open");
      // On to the next file, the way a review goes.
      let next = file?.nextElementSibling;
      while (next && !next.matches("details[data-stop]")) next = next.nextElementSibling;
      if (next) landOn(next);
    });
  }
}

// The folder tree beside the files (dovre#299): a viewed file ticked, the one I'm in marked.
function treeLink(file) {
  return file?.id ? document.querySelector('.dfile-tree a[href="#' + CSS.escape(file.id) + '"]') : null;
}
function treeSeen(root) {
  for (const box of root.querySelectorAll("input.viewed[data-key]")) treeLink(box.closest("details"))?.classList.toggle("seen", box.checked);
}
let treeWatch = null;
function treeCurrent(root) {
  if (!("IntersectionObserver" in window) || !root.querySelector?.(".dfile-tree")) return;
  treeWatch?.disconnect();
  const showing = new Set();
  treeWatch = new IntersectionObserver((entries) => {
    for (const e of entries) e.isIntersecting ? showing.add(e.target) : showing.delete(e.target);
    const files = [...document.querySelectorAll(".dfile-list details.dfile")];
    const at = files.find((f) => showing.has(f));
    for (const a of document.querySelectorAll(".dfile-tree a[aria-current]")) a.removeAttribute("aria-current");
    const a = treeLink(at);
    if (!a) return;
    a.setAttribute("aria-current", "location");
    // Keep it in sight in the tree, without scrolling the page.
    const tree = a.closest(".dfile-tree"), r = a.getBoundingClientRect(), t = tree.getBoundingClientRect();
    if (r.top < t.top || r.bottom > t.bottom) tree.scrollTop += r.top - t.top - t.height / 3;
  }, { rootMargin: "0px 0px -60% 0px" });
  for (const f of document.querySelectorAll(".dfile-list details.dfile")) treeWatch.observe(f);
}

// ── My review on a PR's files (dovre#106): a line's + opens the comment form under it; shift-click
// another line's + in the same file and side for a range. Without this, the + is a link to the page
// with the form open there. ──
let picked = null;
function unpick() {
  for (const el of document.querySelectorAll(".d-picked")) el.classList.remove("d-picked");
  for (const el of document.querySelectorAll(".d-c.picked")) el.classList.remove("picked");
}
/** The rows under a line that belong to it (its threads, comments): the form goes after them. */
function lastOf(row) {
  let r = row;
  while (r.nextElementSibling && /\bd-(threads|drafts)\b/.test(r.nextElementSibling.className)) r = r.nextElementSibling;
  return r;
}
function commentAt(a, shift) {
  const tpl = $("c-form");
  const file = a.closest("details[data-path]");
  if (!tpl || !file) return false;
  const side = a.dataset.side, line = Number(a.dataset.line);
  const range = shift && picked && picked.file === file && picked.side === side && picked.line !== line;
  const start = range ? Math.min(picked.line, line) : 0;
  const end = range ? Math.max(picked.line, line) : line;
  const endA = range && picked.line > line ? picked.a : a;
  const was = document.getElementById("c-new");
  const typed = was?.querySelector("textarea")?.value || "";
  was?.remove();
  unpick();
  for (const el of file.querySelectorAll(".d-c")) {
    const n = Number(el.dataset.line);
    if (el.dataset.side === side && n >= (start || end) && n <= end) el.closest("tr")?.classList.add("d-picked");
  }
  a.classList.add("picked");
  picked = range ? null : { file, side, line, a };
  const row = tpl.content.firstElementChild.cloneNode(true);
  row.dataset.js = "1";
  const set = (name, v) => { const f = row.querySelector('[name="' + name + '"]'); if (f) f.value = String(v); };
  set("path", file.dataset.path);
  set("side", side);
  set("line", end);
  set("start", start || "");
  const where = row.querySelector("[data-where]");
  if (where) where.textContent = file.dataset.path + ":" + (start ? start + "–" : "") + end + (side === "LEFT" ? " (removed)" : "");
  lastOf(endA.closest("tr")).after(row);
  const box = row.querySelector("textarea");
  if (box) { box.value = typed; box.focus(); }
  return true;
}
// c: the line under the pointer, else the first one in view.
let lineHere = null;
document.addEventListener("mouseover", (e) => {
  const row = e.target.closest?.(".diff tr");
  if (row?.querySelector(":scope > .code > .d-c")) lineHere = row;
});
function commentKey() {
  let a = lineHere?.isConnected ? lineHere.querySelector(":scope > .code > .d-c") : null;
  if (!a || !inView(a)) a = [...document.querySelectorAll(".diff .d-c")].find((x) => x.getClientRects().length && !insideClosed(x) && inView(x));
  if (!a) return flash("No line to comment on here");
  commentAt(a, false);
}
const inView = (el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
// v: the file I'm in, viewed (its box does the rest: folds it and moves on).
function viewedKey() {
  const files = [...document.querySelectorAll("details.dfile")].filter((d) => d.getClientRects().length);
  const at = stopAt(files);
  const box = files[at < 0 ? 0 : at]?.querySelector("input.viewed");
  if (!box) return flash("No file here");
  if (!box.checked) box.click();
}
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("a.d-c");
  if (a && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.altKey) {
    if (commentAt(a, e.shiftKey)) e.preventDefault();
    return;
  }
  const cancel = e.target.closest?.('#c-new[data-js] [data-cancel]');
  if (cancel) {
    e.preventDefault();
    cancel.closest("#c-new").remove();
    unpick();
    picked = null;
  }
});

function foldDetails(root) {
  for (const el of root.querySelectorAll("details[data-fold]")) {
    const k = "u-fold:" + el.dataset.fold;
    try {
      const saved = localStorage.getItem(k);
      if (saved === "1") el.setAttribute("open", "");
      else if (saved === "0") el.removeAttribute("open");
    } catch {}
    if (el.dataset.foldWired) continue;
    el.dataset.foldWired = "1";
    el.addEventListener("toggle", () => {
      try { localStorage.setItem(k, el.open ? "1" : "0"); } catch {}
    });
  }
}

function enhance(root) {
  tick(root);
  copyButtons(root);
  viewedBoxes(root);
  treeSeen(root);
  treeCurrent(root);
  fitFeed();
  foldDetails(root);
}

// ── The app: offline page when the server is down, and installing it as its own app ──
// Elements are looked up when used: a whole-page swap (below) replaces them.
const $ = (id) => document.getElementById(id);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => null);
let installPrompt = null;
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
  const b = $("install");
  if (b) b.hidden = false;
});
// Web Push: a pack's <button data-push-subscribe="/base"> asks base/public-key, subscribes this
// device and posts it to base/subscribe. The base is a path on this app, nothing else.
document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("button[data-push-subscribe]");
  if (!b) return;
  const base = b.dataset.pushSubscribe || "";
  if (!/^\/[A-Za-z0-9/_-]*$/.test(base) || base.startsWith("//")) return;
  const label = b.textContent;
  const fail = (why) => { b.disabled = false; b.textContent = label; alert("Couldn't subscribe: " + why); };
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return fail("this browser has no Web Push.");
  b.disabled = true;
  b.textContent = "Subscribing…";
  try {
    if ((await Notification.requestPermission()) !== "granted") return fail("notifications aren't allowed.");
    const reg = await navigator.serviceWorker.ready;
    const k = await fetch(base + "/public-key", { cache: "no-store" });
    const kj = await k.json().catch(() => ({}));
    if (!k.ok || !kj.publicKey) return fail(kj.error || "no public key (" + k.status + ").");
    const bin = atob(kj.publicKey.replace(/-/g, "+").replace(/_/g, "/"));
    const key = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const j = sub.toJSON();
    const r = await fetch(base + "/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: sub.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth, userAgent: navigator.userAgent }),
    });
    if (!r.ok) return fail((await r.json().catch(() => ({}))).error || "the server said " + r.status + ".");
    location.reload();
  } catch (err) {
    fail(err?.message || String(err));
  }
});
document.addEventListener("click", async (e) => {
  if (!e.target.closest?.("#install") || !installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice.catch(() => null);
  installPrompt = null;
  const b = $("install");
  if (b) b.hidden = true;
});
addEventListener("appinstalled", () => { const b = $("install"); if (b) b.hidden = true; });

// ── Going somewhere: a thin bar at the top once a page takes longer than a blink, and a pressed
// button says it's working (and can't be pressed twice). Pages cross-fade (CSS @view-transition). ──
let goingTimer = 0;
function going() {
  clearTimeout(goingTimer);
  goingTimer = setTimeout(() => document.documentElement.classList.add("going"), 120);
}
function arrived() {
  clearTimeout(goingTimer);
  document.documentElement.classList.remove("going");
  for (const b of document.querySelectorAll("button.busy")) {
    b.classList.remove("busy");
    b.disabled = false;
    b.removeAttribute("aria-busy");
    if (b.dataset.idle) b.textContent = b.dataset.idle;
  }
}
addEventListener("pageshow", arrived);

// ── The side menu: on a narrow screen the menu button opens it. ──
document.addEventListener("click", (e) => {
  const menu = e.target.closest?.("#side-menu, #tab-more");
  const side = $("side");
  if (!side) return;
  if (menu) return sideOpen(!side.classList.contains("open"));
  // On the phone with the tab bar, More is a sheet: a tap outside it closes it.
  if (side.classList.contains("open") && $("tab-more") && !e.target.closest?.("#side-sheet")) sideOpen(false);
});
function sideOpen(open) {
  $("side")?.classList.toggle("open", open);
  for (const b of [$("side-menu"), $("tab-more")]) b?.setAttribute("aria-expanded", String(open));
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("side")?.classList.contains("open")) sideOpen(false);
});

// ── Every page says how long it took to arrive, and where the time went (POST /perf → Settings → Page speed;
// a slow one also to data/perf.log; timings only). The route is the server's, from Server-Timing. ──
addEventListener("load", () => setTimeout(() => {
  const n = performance.getEntriesByType("navigation")[0];
  if (!n || !n.duration) return;
  const route = (n.serverTiming || []).find((t) => t.name === "route")?.description;
  const ms = (a, b) => Math.max(0, Math.round(n[b] - n[a]));
  const body = JSON.stringify({
    path: location.pathname, route, type: n.type, total: Math.round(n.duration),
    redirect: ms("redirectStart", "redirectEnd"), worker: n.workerStart ? ms("workerStart", "fetchStart") : 0,
    connect: ms("fetchStart", "requestStart"), wait: ms("requestStart", "responseStart"), download: ms("responseStart", "responseEnd"),
    dom: ms("responseEnd", "domContentLoadedEventEnd"), load: ms("domContentLoadedEventEnd", "loadEventEnd"),
  });
  try { navigator.sendBeacon("/perf", new Blob([body], { type: "application/json" })); } catch {}
}, 0));
document.addEventListener("click", (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest?.("a[href]");
  if (!a || a.target || a.hasAttribute("download")) return;
  const to = new URL(a.href, location.href);
  if (to.origin !== location.origin || (to.pathname === location.pathname && to.search === location.search && to.hash)) return;
  going();
});
document.addEventListener("submit", (e) => {
  const form = e.target;
  if (e.defaultPrevented || form.target) return;
  if (form.id === "refresh") return refresh(e);
  if (form.matches("form[data-send]")) return sendQuiet(e, form);
  const b = e.submitter;
  if (b && b.hasAttribute("data-undo") && !form.dataset.undoSend) return holdWrite(e, form, b);
  going();
  if (!b || b.tagName !== "BUTTON") return;
  b.classList.add("busy");
  b.setAttribute("aria-busy", "true");
  if (b.dataset.busy) { b.dataset.idle = b.textContent; b.textContent = b.dataset.busy; }
  // After the form has taken the button's name and value: a second press does nothing.
  setTimeout(() => (b.disabled = true), 0);
});

// ── 5-second Undo toast for one-click verified writes (button[data-undo]). ──
const UNDO_MS = 5000;
let pendingUndo = null;
function holdWrite(e, form, btn) {
  if (pendingUndo) pendingUndo.flush();
  e.preventDefault();
  btn.disabled = true;
  btn.classList.add("busy");
  const label = (btn.textContent || "Action").trim();
  const el = document.createElement("div");
  el.className = "undo-bar";
  el.setAttribute("role", "status");
  el.setAttribute("aria-live", "polite");
  const msg = document.createElement("span");
  msg.className = "undo-msg";
  const sec = document.createElement("b");
  sec.className = "undo-sec";
  sec.textContent = String(Math.ceil(UNDO_MS / 1000));
  msg.append(label + " · sending in ", sec, " s");
  const undoBtn = document.createElement("button");
  undoBtn.type = "button";
  undoBtn.className = "sm primary undo-btn";
  undoBtn.textContent = "Undo";
  const nowBtn = document.createElement("button");
  nowBtn.type = "button";
  nowBtn.className = "sm ghost undo-now";
  nowBtn.textContent = "Send now";
  const prog = document.createElement("span");
  prog.className = "undo-prog";
  prog.setAttribute("aria-hidden", "true");
  el.append(msg, undoBtn, nowBtn, prog);
  document.body.append(el);
  const end = Date.now() + UNDO_MS;
  let timer = 0;
  let tick = 0;
  const clear = () => {
    clearTimeout(timer);
    clearInterval(tick);
    el.remove();
    pendingUndo = null;
  };
  const cancel = () => {
    if (!pendingUndo) return;
    clear();
    btn.disabled = false;
    btn.classList.remove("busy");
    btn.focus();
  };
  const flush = () => {
    if (!pendingUndo) return;
    clear();
    btn.disabled = false;
    form.dataset.undoSend = "1";
    if (typeof form.requestSubmit === "function") form.requestSubmit(btn);
    else form.submit();
  };
  undoBtn.addEventListener("click", cancel);
  nowBtn.addEventListener("click", flush);
  tick = setInterval(() => {
    sec.textContent = String(Math.max(1, Math.ceil((end - Date.now()) / 1000)));
  }, 250);
  timer = setTimeout(flush, UNDO_MS);
  pendingUndo = { form, cancel, flush };
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && pendingUndo) {
    e.preventDefault();
    pendingUndo.cancel();
  }
});

// ── A chat's box (form[data-send], a pack's chat page: Teams): a message goes out in the background.
// The box clears at once and the message shows, dimmed (.tchat > .tmsg.mine.pending, styled by the
// pack), until the chat swaps in the real one. If the post itself fails, the text comes back to the
// box; if the app refuses it, the chat says so (with the text) when it swaps. ──
async function sendQuiet(e, form) {
  e.preventDefault();
  const box = form.querySelector("textarea");
  const text = box ? box.value : "";
  if (!text.trim()) return;
  const body = new URLSearchParams(new FormData(form));
  box.value = "";
  const list = document.querySelector(".tchat");
  let li;
  if (list) {
    li = document.createElement("li");
    li.className = "tmsg mine pending";
    const p = document.createElement("p");
    p.className = "tmsg-t";
    p.textContent = text;
    li.append(p);
    list.append(li);
    li.scrollIntoView({ block: "end" });
  }
  try {
    const res = await fetch(form.action, { method: "POST", body, credentials: "same-origin", headers: { "x-dovre-send": "1" } });
    if (!res.ok) throw new Error(String(res.status));
  } catch {
    if (!box.value) box.value = text;
    if (li) li.remove();
  }
  box.focus();
}
// Enter sends; Shift+Enter is a new line.
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
  const box = e.target.closest && e.target.closest("form[data-send] textarea");
  if (!box) return;
  e.preventDefault();
  box.form.requestSubmit();
});

// ── Refresh gathers in the background; the page swaps itself when the new data lands ──
function syncing() {
  const s = $("synced");
  if (s) s.textContent = "Syncing…";
  $("live-dot")?.classList.add("sync");
}
async function refresh(e) {
  e.preventDefault();
  syncing();
  try { await fetch("/refresh", { method: "POST", credentials: "same-origin", redirect: "manual" }); } catch {}
}

// ── Live: the server says when something changed (GET /events, Server-Sent Events; hosted, the /live socket); the page then
// fetches itself and swaps its data-live regions in place. Nothing reloads, nothing is lost:
// open rows stay open, and a region with unsent typing or an open confirm is left alone until it's done.
// A page that moved (an agent run that became its session) or was still gathering swaps whole.
// Topics a page cares about: <meta name="u-topics" content="snapshot run:<id>"> (default: snapshot). ──
const topicsOf = (doc) => {
  const m = doc.querySelector('meta[name="u-topics"]');
  return (m ? m.content : "snapshot").split(/\s+/).filter(Boolean);
};
let wanted = topicsOf(document);
const tzOf = (doc) => doc.querySelector('meta[name="u-tz"]')?.getAttribute("content") || "UTC";
// Hosted without a set timezone: tell the server this browser's, so the next page's times are local.
if (document.querySelector('meta[name="u-tz-auto"]')) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (zone && zone !== tzOf(document)) document.cookie = "u-tz=" + encodeURIComponent(zone) + "; path=/; max-age=31536000; SameSite=Lax" + (location.protocol === "https:" ? "; Secure" : "");
}
const clock = (at) => new Intl.DateTimeFormat("en-GB", { timeZone: tzOf(document), hour: "2-digit", minute: "2-digit" }).format(at);

function busyWith(region) {
  if (pendingUndo && region.contains(pendingUndo.form)) return true;
  if (region.contains(document.activeElement) && typing(document.activeElement)) return true;
  if (region.querySelector("details.confirm[open]")) return true;
  for (const f of region.querySelectorAll("textarea, input[type=text], input:not([type])")) if (f.value !== f.defaultValue) return true;
  return false;
}

// ── Motion (WP-S5): what a swap changes moves a little, so the eye finds it. What's new comes in
// (.fresh), what's gone fades out first (.leaving), a count that changed bumps (.bump), and an agent's
// turn that finished settles (.settled). The CSS is in src/ui/style.ts; under reduced motion, nothing moves. ──
/** Less motion: the system asks for it, and Settings → Look doesn't say Always (data-motion on <html>). */
const lessMotion = () => document.documentElement.dataset.motion !== "always" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const STILL = lessMotion();
/** Things a page names (an id, or data-key on a list's items): new ones enter, gone ones leave. */
const keyOf = (el) => (el.dataset.key ? "k:" + el.dataset.key : el.id ? "#" + el.id : "");
const keyed = (root) => new Map([...root.querySelectorAll("[data-key],[id]")].map((el) => [keyOf(el), el]));
const outermost = (els) => els.filter((el) => !els.some((o) => o !== el && o.contains(el)));
/** What a message says: its text, not the "working…" line around it, so a finished turn matches what streamed. */
const said = (el) => (el.querySelector(".bubble > .md") ?? el).textContent.replace(/\s+/g, " ").trim().slice(0, 600);
/** Lists that grow at the end without names: a conversation, the calls an agent is making, the paragraphs it's writing. */
const GROWS = ["[data-follow]", "[data-grow]", ".turn-row.live .bubble > .md"];
/** A count in a badge (the menu, the tab bar, a dock button): numbers only, keyed by where it sits. */
const badges = (root) => {
  const out = new Map();
  for (const b of root.querySelectorAll("a b, button b")) {
    if (!/^[@\d\s+]+$/.test(b.textContent)) continue;
    const at = b.closest("a[href]")?.getAttribute("href") || b.closest("[id]")?.id || "";
    let k = at, n = 0;
    while (out.has(k)) k = at + "|" + ++n;
    out.set(k, b);
  }
  return out;
};
// Done moving, the marks go: a region the server sends again unchanged then still matches what's on screen.
const MOVED = { enter: "fresh", "fe-in": "fresh", bump: "bump", settle: "settled" };
document.addEventListener("animationend", (e) => {
  const cls = MOVED[e.animationName];
  const el = e.animationName === "settle" ? e.target.parentElement : e.target;
  if (!cls || !el?.classList.contains(cls)) return;
  el.classList.remove(cls);
  if (!el.classList.length) el.removeAttribute("class");
});
/** Marks what moves in the new copy of a region; returns what in the old one is leaving. */
function motion(region, copy) {
  if (STILL) return [];
  const before = keyed(region), after = keyed(copy);
  const entering = outermost([...after].filter(([k]) => k && !before.has(k)).map(([, el]) => el)).filter((el) => !el.closest(".live"));
  for (const el of entering) el.classList.add("fresh");
  for (const kind of GROWS) {
    const olds = [...region.querySelectorAll(kind)], news = [...copy.querySelectorAll(kind)];
    if (olds.length === news.length) news.forEach((list, i) => {
      // What the old list said, the live turn's words included, so the turn it becomes isn't new.
      const was = [...olds[i].children].map(said).filter(Boolean);
      for (const el of list.children) {
        if (el.classList.contains("live") || el.closest(".fresh")) continue;
        const s = said(el);
        // Seen before, or the same text grown longer (a paragraph still being written, a turn that finished).
        if (s && !was.some((w) => s === w || s.startsWith(w))) el.classList.add("fresh");
      }
    });
  }
  if (region.querySelector(".turn-row.live") && !copy.querySelector(".turn-row.live")) {
    const done = [...copy.querySelectorAll(".turn-row.agent")].pop();
    if (done && !done.classList.contains("fresh")) done.classList.add("settled");
  }
  const counts = badges(region);
  for (const [k, b] of badges(copy)) if (counts.get(k)?.textContent !== b.textContent) b.classList.add("bump");
  const going = outermost([...before].filter(([k]) => k && !after.has(k)).map(([, el]) => el)).filter((el) => !el.closest(".live"));
  return going.length <= 8 ? going : [];
}

let inFlight = false;
let queued = false;
/** The f / F hint letters on screen (below), and whether a live update waits for them to go. */
let hints = null;
let swapAfterHints = false;
async function swap() {
  if (hints) { swapAfterHints = true; return; }
  if (inFlight) { queued = true; return; }
  inFlight = true;
  const followed = followState();
  try {
    const res = await fetch(location.href, { headers: { accept: "text/html" }, credentials: "same-origin" });
    if (res.ok && (res.headers.get("content-type") || "").startsWith("text/html")) {
      const next = new DOMParser().parseFromString(await res.text(), "text/html");
      const to = new URL(res.url);
      const moved = res.redirected && to.pathname !== location.pathname;
      if (moved) history.replaceState(null, "", to.pathname + to.search + location.hash);
      if ((moved || document.querySelector("[data-pending]")) && !next.querySelector("[data-pending]")) {
        if (!busyWith(document.body)) {
          const live = $("live-dot")?.classList.contains("on");
          document.body.replaceWith(document.importNode(next.body, true));
          if (live) $("live-dot")?.classList.add("on");
          enhance(document);
          bellState(false);
          dockRestore();
          railBuild();
        }
      } else if (next.querySelector("[data-pending]") && !document.querySelector("[data-pending]")) {
        // A loaded page came back still loading (hosted, a fresh isolate reading the PR): ask again soon rather than lose the change.
        later(1500);
      } else {
        for (const region of document.querySelectorAll("[data-live][id]")) {
          const fresh = next.getElementById(region.id);
          if (!fresh || busyWith(region)) continue;
          if (fresh.innerHTML === region.innerHTML) continue;
          const copy = document.importNode(fresh, true);
          for (const d of region.querySelectorAll("details[open][id]")) copy.querySelector("#" + CSS.escape(d.id))?.setAttribute("open", "");
          for (const d of region.querySelectorAll("details[id]:not([open])")) copy.querySelector("#" + CSS.escape(d.id))?.removeAttribute("open");
          const going = motion(region, copy);
          if (going.length) {
            for (const el of going) el.classList.add("leaving");
            await new Promise((r) => setTimeout(r, 180));
            if (busyWith(region)) { for (const el of going) el.classList.remove("leaving"); continue; }
          }
          // Something that scrolls on its own keeps its place.
          const scrolled = [...region.querySelectorAll("[data-keep-scroll][id]")].map((el) => [el.id, el.scrollTop]);
          // A pack's script carries over what it shows there (a line, a mood).
          document.dispatchEvent(new CustomEvent("dovre:swap", { detail: { from: region, to: copy } }));
          region.replaceWith(copy);
          for (const [id, top] of scrolled) { const el = document.getElementById(id); if (el) el.scrollTop = top; }
          enhance(copy);
        }
      }
      followAfter(followed);
      wanted = topicsOf(next);
      const t = next.querySelector("title");
      if (t) document.title = t.textContent;
    }
  } catch {}
  inFlight = false;
  if (queued) { queued = false; swap(); }
}
let soon = 0;
const later = (ms) => { clearTimeout(soon); soon = setTimeout(swap, ms); };

// ── Desktop notifications: the server says when something new needs me; shown only when I'm not looking ──
// A page that may notify says so when it connects; while none may, the server sends a Windows toast.
const canNotify = () => "Notification" in window && Notification.permission === "granted";
function bellState(asked) {
  const bell = $("bell");
  if (!bell) return;
  const p = "Notification" in window ? Notification.permission : "denied";
  bell.hidden = p === "granted";
  const note = $("bell-note");
  // Hosted (its pages listen on the hub's socket) there's no toast to fall back on.
  if (note && document.querySelector('meta[name="u-live"]')?.content === "ws") note.textContent =
    p === "granted" ? "This browser shows them." :
    p === "denied" ? "Blocked in this browser: allow notifications for this site in its settings to get them." : "";
  else if (note) note.textContent =
    p === "granted" ? "This window shows them." :
    asked ? "Edge held the request back (an app window has no address bar to ask in). Windows toasts carry on; to allow it here, open the window's … menu → App info → Permissions." :
    p === "denied" ? "Blocked for this window. Windows toasts carry on." : "Windows toasts for now.";
}
document.addEventListener("click", async (e) => {
  if (!e.target.closest?.("#bell")) return;
  try { await Notification.requestPermission(); } catch {}
  bellState(true);
  if (canNotify()) reconnect();
});
bellState(false);
function notify(notes) {
  if (!canNotify()) return;
  if (!document.hidden && document.hasFocus()) return;
  for (const n of notes) {
    try {
      const shown = new Notification(n.title, { body: n.body || "", tag: n.tag, icon: "/assets/icon-192.png" });
      shown.onclick = () => { window.focus(); if (n.url) location.href = n.url; shown.close(); };
    } catch {}
  }
}


let lastEvent = Date.now();
let es = null;
function onChange(c) {
  lastEvent = Date.now();
  const s = $("synced");
  if (c.synced && s) { s.textContent = "Synced " + clock(c.synced); $("live-dot")?.classList.remove("sync"); }
  if (c.notes && c.notes.length) notify(c.notes);
  const topics = c.topics || [];
  dockChange(topics);
  // For the packs' scripts (Pack.script), which hear it through dovreOn (src/ui/on.js.ts).
  document.dispatchEvent(new CustomEvent("dovre:change", { detail: c }));
  if (topics.some((t) => wanted.includes(t)) || document.querySelector("[data-pending]")) later(topics.some((t) => t.startsWith("run:")) ? 120 : 300);
}
// Hosted (H5): the hub's socket, which lets the hub sleep while the tab is idle. Its keep-alive
// "ping" is answered "pong" without waking it. A socket that never opens three times running: /events.
// The page says which login its snapshot was gathered as (u-as), so the hub sends it that one's changes.
const WS = document.querySelector('meta[name="u-live"]')?.content === "ws" && "WebSocket" in window;
const AS = document.querySelector('meta[name="u-as"]')?.content || "";
const asQuery = (sep) => (AS ? sep + "as=" + encodeURIComponent(AS) : "");
let ws = null, wsFails = 0, wsOff = false, wsEver = false;
function socket() {
  let opened = false, ping = 0;
  const s = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/live" + asQuery("?"));
  ws = s;
  s.addEventListener("open", () => {
    opened = true;
    wsFails = 0;
    $("live-dot")?.classList.add("on");
    lastEvent = Date.now();
    // Back after a drop: what changed meanwhile.
    if (wsEver) later(50);
    wsEver = true;
    ping = setInterval(() => { try { s.send("ping"); } catch {} }, 30000);
  });
  s.addEventListener("message", (e) => {
    lastEvent = Date.now();
    if (e.data === "pong") return;
    let c = {};
    try { c = JSON.parse(e.data); } catch {}
    onChange(c);
  });
  s.addEventListener("close", (e) => {
    clearInterval(ping);
    $("live-dot")?.classList.remove("on");
    if (ws === s) ws = null;
    // No room for this page just now (the hub's FULL): it asks again in a while, and the minute's look
    // below carries on meanwhile. Not /events: a stream would cost the hub more than the socket.
    if (e.code === 4008) { setTimeout(connect, 300000 + Math.random() * 30000); return; }
    if (!opened && ++wsFails >= 3) { wsOff = true; connect(); return; }
    setTimeout(connect, Math.min(30000, 1000 * 2 ** Math.min(wsFails, 5)) + Math.random() * 500);
  });
}
// The socket carries every note (the page decides whether to show it), so a change of notifying
// keeps it; a stream reopens with ?notify=1.
function reconnect() { if (WS && !wsOff) return; es?.close(); connect(); }
function connect() {
  if (WS && !wsOff) { if (!ws) socket(); return; }
  es = new EventSource(canNotify() ? "/events?notify=1" + asQuery("&") : "/events" + asQuery("?"));
  es.addEventListener("open", () => { $("live-dot")?.classList.add("on"); lastEvent = Date.now(); });
  es.addEventListener("error", () => $("live-dot")?.classList.remove("on"));
  es.addEventListener("ping", () => { lastEvent = Date.now(); });
  es.addEventListener("change", (e) => {
    let c = {};
    try { c = JSON.parse(e.data); } catch {}
    onChange(c);
  });
}
// A dock's frame has none of its own: its page passes changes on (dockChange, below).
if ((WS || "EventSource" in window) && !framed) {
  // After the page has loaded, so a held-open stream never keeps it "loading".
  if (document.readyState === "complete") setTimeout(connect, 200);
  else addEventListener("load", () => setTimeout(connect, 200));
  // Coming back to the window (or waking the laptop): catch up at once.
  document.addEventListener("visibilitychange", () => { if (!document.hidden) later(50); });
}
// Without a working event stream, look again every minute; every few seconds while still gathering.
setInterval(() => { if (!framed && Date.now() - lastEvent > 90000 && !document.hidden) swap(); }, 60000);
setInterval(() => { if (document.querySelector("[data-pending]")) swap(); }, 3000);
// A page whose data moves faster than anything the hub hears (a site's visits as they happen) asks to
// be looked at again every N seconds while it's on screen: <meta name="u-every" content="15"> (5 or more).
let looked = Date.now();
setInterval(() => {
  const n = Number(document.querySelector('meta[name="u-every"]')?.content);
  if (!(n >= 5) || document.hidden || Date.now() - looked < n * 1000) return;
  looked = Date.now();
  swap();
}, 1000);

// ── Saved settings restart Dovre: wait until a new server answers, then open the page it names ──
{
  const r = document.querySelector("[data-restarting]");
  const then = r?.getAttribute("data-then") || "/";
  if (r && then.startsWith("/") && !then.startsWith("//")) {
    const was = r.getAttribute("data-restarting");
    let tries = 0;
    const look = async () => {
      if (++tries > 120) return;
      try {
        const res = await fetch("/settings/started", { cache: "no-store" });
        if (res.ok && (await res.text()) !== was) { location.replace(then); return; }
      } catch {}
      setTimeout(look, 500);
    };
    setTimeout(look, 800);
  }
}

// ── Tap a chart's day: its numbers in a line under the chart (a phone shows no hover) ──
// Every mark already names itself in a <title>; this only says it out loud on a tap or click.
document.addEventListener("click", (e) => {
  const hit = e.target.closest?.("figure.viz svg .hit, figure.viz svg rect.cell");
  if (!hit) return;
  const title = hit.querySelector("title");
  const figure = hit.closest("figure.viz");
  if (!title || !figure) return;
  let out = figure.querySelector(":scope > .readout");
  if (!out) {
    out = document.createElement("p");
    out.className = "readout";
    out.setAttribute("aria-live", "polite");
    const after = [...figure.querySelectorAll(":scope > svg")].pop();
    after ? after.after(out) : figure.append(out);
  }
  for (const el of figure.querySelectorAll(".picked")) el.classList.remove("picked");
  const mark = hit.closest("g.col") || hit;
  mark.classList.add("picked");
  out.textContent = title.textContent;
});

// ── Keys, the way Vimium has them: f puts letters on everything clickable (type them to press it),
// j/k scroll, gg/G top and bottom, H/L back and forward, g <letter> goes to a section, ? lists them.
// They never fire while typing in a field, in a dialog, or with Ctrl/Alt/Meta held. ──
const GO = ${JSON.stringify(GO_KEYS)};
// A section whose pack is off here: its letter does nothing.
for (const k of (document.querySelector('meta[name="u-go-off"]')?.content || "").split(" ")) delete GO[k];
const KEYS = [
  ["Hints", [["f", "Letters on everything clickable: type them to press it"], ["F", "The same, links open in a new window"], ["Backspace", "Take back a letter"], ["Esc", "Put the letters away"]]],
  ["Moving", [["j / k", "Scroll down / up"], ["d / u", "Half a page down / up"], ["g g", "To the top"], ["G", "To the bottom, or the latest"], ["J / K", "Next / previous item: a reply, a hunk, a comment, a row"], ["] / [", "Next / previous section: your message, a file"], ["o", "The sections, to jump to one"], ["p", "Preview the row you're on beside the list (wide windows); then j / k step through the list, Enter opens it in full, Esc closes"], ["Enter", "Open the row"]]],
  ["Going to", [["Ctrl K", "Search everything (pages, PRs, agents, worktrees, what your apps add), or do what this page offers: type > for only things to do"], ["g 1–4", "Jump to Today / Work / Apps / Code & Agents"], ["g h", "Today"], ["g d", "Deploys"], ["g a", "Agents"], ["g p", "Pull requests"], ["g m", "Moved"], ["g w", "Worktrees"], ["g n", "New agent session"], ["g c", "New work"], ["g t", "My list"], ["g r", "Report a bug, from this page"], ["H / L", "Back / forward"]]],
  ["This page", [["r", "Refresh the data"], ["y y", "Copy the page's address"], ["a", "Add to My list, with details"], ["c", "A PR's files: comment on the line under the pointer (Ctrl Enter adds it)"], ["v", "A PR's files: mark the file you're in viewed, on to the next"], [".", "An agent session: stop its turn"], ["A", "An agent asks: allow it (the top one on Agents)"], ["g i", "The first text field"], ["/", "Search this page, or everything"], ["?", "These keys"], ["Esc", "Leave a field, close a dialog"]]],
];
let help = null;
function showHelp() {
  if (!help) {
    help = document.createElement("dialog");
    help.className = "keys";
    const title = document.createElement("h2");
    title.textContent = "Keys";
    const groups = document.createElement("div");
    groups.className = "key-groups";
    // The packs' docks with a key of their own (Teams: T).
    const docked = DOCKS.filter((d) => d.letter).map((d) => [d.letter, d.title + ": open or close its panel"]);
    for (const [name, listed] of KEYS) {
      const keys = name === "This page" ? [...listed.slice(0, 1), ...docked, ...listed.slice(1)] : listed;
      const group = document.createElement("section");
      const h = document.createElement("h3");
      h.textContent = name + (keysOff({ Hints: "hints", Moving: "moving", "Going to": "going", "This page": "page" }[name]) ? " (off in Settings)" : "");
      const list = document.createElement("dl");
      for (const [key, what] of keys) {
        const dt = document.createElement("dt");
        const kbd = document.createElement("kbd");
        kbd.textContent = key;
        dt.append(kbd);
        const dd = document.createElement("dd");
        dd.textContent = what;
        list.append(dt, dd);
      }
      group.append(h, list);
      groups.append(group);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "Close";
    close.addEventListener("click", () => help.close());
    help.append(title, groups, close);
    document.body.append(help);
  }
  help.showModal();
}
const rows = () => [...document.querySelectorAll("main ul.list > li > a.item, main ul.list > li > details > summary.item")];
function move(by) {
  const all = rows();
  if (!all.length) return;
  const at = all.indexOf(document.activeElement);
  const next = all[at < 0 ? (by > 0 ? 0 : all.length - 1) : Math.min(all.length - 1, Math.max(0, at + by))];
  next.focus();
  next.scrollIntoView({ block: "nearest" });
}

// ── Hints (f / F): a letter label at the top-left of every clickable thing in view ──
const HINT_CHARS = "sadfjklewcmpgh";
const CLICKABLE = 'a[href], button, summary, input:not([type="hidden"]), select, textarea, label, [role="button"], [tabindex]:not([tabindex="-1"])';
function insideClosed(el) {
  for (let d = el.parentElement && el.parentElement.closest("details"); d; d = d.parentElement && d.parentElement.closest("details"))
    if (!d.open && !(el.tagName === "SUMMARY" && el.parentElement === d)) return true;
  return false;
}
function targets() {
  const out = [];
  const seen = new Set();
  for (const el of document.querySelectorAll(CLICKABLE)) {
    if (el.disabled || el.closest(".key-hints")) continue;
    // A label only counts when it toggles a box; the box inside it then needs no label of its own.
    if (el.tagName === "LABEL") {
      const box = el.querySelector('input[type="checkbox"], input[type="radio"]');
      if (!box || box.disabled) continue;
      seen.add(box);
    }
    if (seen.has(el)) continue;
    // Inside a closed <details> (its own summary aside): Edge still gives it a box, but it isn't shown.
    if (insideClosed(el)) continue;
    // Nothing drawn (display:none, hidden, zero-size, out of view), nothing to press.
    const box = [...el.getClientRects()].find((r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth);
    if (!box || getComputedStyle(el).visibility === "hidden") continue;
    // A modal dialog that's open: only what's in it.
    const modal = document.querySelector("dialog[open]");
    if (modal && !modal.contains(el)) continue;
    seen.add(el);
    out.push({ el, box });
  }
  return out;
}
function showHints(newTab) {
  hideHints();
  const found = targets();
  if (!found.length) return;
  const labels = hintLabels(found.length, HINT_CHARS);
  const layer = document.createElement("div");
  layer.className = "key-hints";
  layer.setAttribute("aria-hidden", "true");
  const items = found.map((t, i) => {
    const node = document.createElement("span");
    node.className = "key-hint";
    node.style.left = Math.max(0, Math.round(t.box.left)) + "px";
    node.style.top = Math.max(0, Math.round(t.box.top)) + "px";
    const typed = document.createElement("span");
    typed.className = "key-hint-typed";
    const rest = document.createTextNode(labels[i]);
    node.append(typed, rest);
    layer.append(node);
    return { el: t.el, label: labels[i], node, typed, rest };
  });
  document.body.append(layer);
  hints = { layer, items, typed: "", newTab };
  addEventListener("scroll", hideHints, { capture: true, passive: true });
  addEventListener("resize", hideHints);
  addEventListener("mousedown", hideHints, true);
}
function hideHints() {
  if (!hints) return;
  hints.layer.remove();
  hints = null;
  removeEventListener("scroll", hideHints, { capture: true });
  removeEventListener("resize", hideHints);
  removeEventListener("mousedown", hideHints, true);
  // A live update that came while they were up waited for them (it would have moved what they point at).
  if (swapAfterHints) { swapAfterHints = false; later(50); }
}
function narrow() {
  for (const it of hints.items) {
    const on = it.label.startsWith(hints.typed);
    it.node.hidden = !on;
    it.typed.textContent = on ? hints.typed : "";
    it.rest.textContent = on ? it.label.slice(hints.typed.length) : it.label;
  }
}
function press(el, newTab) {
  hideHints();
  if (newTab && el.tagName === "A" && el.href) { openNew(el.href); return; }
  const tag = el.tagName;
  const field = tag === "TEXTAREA" || tag === "SELECT" || (tag === "INPUT" && !/^(checkbox|radio|button|submit|reset|file|color|range|image)$/i.test(el.type || ""));
  if (field) {
    el.focus();
    if (tag !== "SELECT" && typeof el.select === "function") try { el.select(); } catch {}
    return;
  }
  if (tag !== "LABEL") el.focus({ preventScroll: true });
  el.click();
}
function hintKey(e) {
  e.preventDefault();
  e.stopPropagation();
  if (e.key === "Escape") return hideHints();
  if (e.key === "Backspace") { hints.typed = hints.typed.slice(0, -1); return narrow(); }
  const ch = e.key.length === 1 ? e.key.toLowerCase() : "";
  if (!ch || !HINT_CHARS.includes(ch)) return hideHints();
  const typed = hints.typed + ch;
  const left = hints.items.filter((it) => it.label.startsWith(typed));
  // A letter that matches nothing is ignored, so a slip doesn't throw the letters away.
  if (!left.length) return;
  hints.typed = typed;
  const hit = left.find((it) => it.label === typed);
  if (hit && left.length === 1) return press(hit.el, hints.newTab);
  narrow();
}

// ── The rest of the keys ──
const smooth = () => (lessMotion() ? "auto" : "smooth");
/** What scrolls on this page: a page that fills the screen marks its one scroller data-scroller; else the window. */
const pageScroller = () => document.querySelector("[data-scroller]") || window;
const scrollBy_ = (dy) => pageScroller().scrollBy({ top: dy, behavior: smooth() });
// Settings → Keys (dovre#87, src/keys.ts): how far j/k scroll, and the groups switched off.
const KEYPREFS = (() => {
  try { return JSON.parse(document.querySelector('meta[name="u-keys"]')?.content || "{}"); } catch { return {}; }
})();
const STEP = Number(KEYPREFS.scroll) || 70;
const keysOff = (group) => Array.isArray(KEYPREFS.off) && KEYPREFS.off.includes(group);
const GROUP_OF = { f: "hints", F: "hints", j: "moving", k: "moving", d: "moving", u: "moving", G: "moving", J: "moving", K: "moving", "]": "moving", "[": "moving", o: "moving", p: "moving", H: "going", L: "going", r: "page", "/": "page", a: "page", c: "page", v: "page", ".": "page", A: "page" };
function flash(text) {
  const el = document.createElement("div");
  el.className = "key-flash";
  el.setAttribute("role", "status");
  el.textContent = text;
  document.body.append(el);
  setTimeout(() => el.remove(), 1400);
}
async function copyAddress() {
  const u = new URL(location.href);
  u.searchParams.delete("tk");
  try {
    await navigator.clipboard.writeText(u.href);
    flash("Copied " + u.pathname + u.search);
  } catch {
    flash("Couldn't copy");
  }
}
function firstField() {
  const f = [...document.querySelectorAll('main input:not([type]), main input[type="text"], main input[type="search"], main input[type="url"], main input[type="email"], main input[type="number"], main textarea')]
    .find((x) => !x.disabled && x.getClientRects().length);
  if (!f) return;
  f.focus();
  try { f.select(); } catch {}
  f.scrollIntoView({ block: "nearest" });
}

let prefix = "";
let prefixTimer = 0;
document.addEventListener("keydown", (e) => {
  if (hints) return hintKey(e);
  // Ctrl K: search, from anywhere but a terminal (where it's the shell's).
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k" && !(e.target.closest && e.target.closest(".xterm")) && !framed) {
    e.preventDefault();
    openPalette();
    return;
  }
  // Ctrl+Enter sends a message box that says it may (form[data-ctrl-enter]); never a form behind a Confirm. Not mid-composition (an IME's Enter picks a word).
  const box = e.target.matches?.("textarea") ? e.target : null;
  const enter = box && e.key === "Enter" && !e.isComposing && !e.altKey;
  const sendable = enter && (e.ctrlKey || e.metaKey) ? box.closest?.("form[data-ctrl-enter]") : null;
  if (sendable) {
    e.preventDefault();
    if (box.value.trim()) sendable.requestSubmit();
    return;
  }
  // AltGr (how a Norwegian keyboard types [ ] and others) arrives as Ctrl+Alt: that's typing, not a shortcut.
  if (e.metaKey || ((e.ctrlKey || e.altKey) && !e.getModifierState?.("AltGraph"))) return;
  if (typing(e.target)) {
    // Esc leaves a field (Vimium's way out), unless something in it wants Esc itself.
    if (e.key === "Escape" && !e.target.closest?.("dialog") && !e.target.closest?.(".xterm")) e.target.blur();
    return;
  }
  if (e.target.closest?.("dialog")) return;
  const k = e.key;
  if (k === "Escape" && (framed || openDock())) { dockOpen(openDock(), false, true); return; }
  if (DOCK_KEYS[k] || (framed && /^[A-Z]$/.test(k) && !"FGHJKL".includes(k))) {
    if (keysOff("docks")) return;
    e.preventDefault(); dockKey(k); return;
  }
  const was = prefix;
  prefix = "";
  clearTimeout(prefixTimer);
  if (was === "g") {
    const group = k === "g" ? "moving" : k === "i" ? "page" : "going";
    if (keysOff(group)) return;
    e.preventDefault();
    if (k === "g") pageScroller().scrollTo({ top: 0, behavior: smooth() });
    else if (k === "i") firstField();
    else if (/^[1-4]$/.test(k)) {
      const a = document.querySelector('#nav [data-loop="' + k + '"] a[href]');
      if (a) { going(); location.href = a.getAttribute("href"); }
      else flash("Nothing in loop " + k);
    } else if (GO[k]) { going(); location.href = GO[k]; }
    return;
  }
  if (was === "y" && k === "y") { if (keysOff("page")) return; e.preventDefault(); copyAddress(); return; }
  if (k === "g" || k === "y") { prefix = k; prefixTimer = setTimeout(() => (prefix = ""), 1200); return; }
  // Previewing (the inspector beside a list): j/k step through the list it came from, the preview following;
  // Enter on the row (or nothing focused) opens the whole page. p previews the row I'm on, or the first.
  if (peeking() && (k === "j" || k === "k")) { if (keysOff("moving")) return; e.preventDefault(); peekStep(k === "j" ? 1 : -1); return; }
  if (peeking() && k === "Enter" && (e.target === document.body || e.target.closest?.(".peeked"))) { e.preventDefault(); going(); location.href = $("peek-full").href; return; }
  if (GROUP_OF[k] && keysOff(GROUP_OF[k])) return;
  const act = {
    f: () => showHints(false),
    F: () => showHints(true),
    j: () => scrollBy_(STEP),
    k: () => scrollBy_(-STEP),
    d: () => scrollBy_(innerHeight / 2),
    u: () => scrollBy_(-innerHeight / 2),
    G: () => toEnd(),
    H: () => history.back(),
    L: () => history.forward(),
    r: () => refresh({ preventDefault() {} }),
    J: () => goStop(1, 2) || move(1),
    K: () => goStop(-1, 2) || move(-1),
    "]": () => goStop(1, 1) || move(1),
    "[": () => goStop(-1, 1) || move(-1),
    o: () => showOutline(),
    p: () => peekHere(),
    // Add to My list with details: here when the page has the form, else on My list.
    a: () => {
      const q = document.getElementById("todo-q");
      if (!q) { going(); location.href = "/todo?add"; return; }
      const more = document.getElementById("todo-add-more");
      if (more) more.open = true;
      q.focus();
    },
    c: () => commentKey(),
    v: () => viewedKey(),
    "?": () => showHelp(),
    "/": () => {
      // The page's own search where it has one (Data, Search); else search everything.
      const search = document.querySelector('main input[type="search"]');
      if (search) { search.focus(); search.select(); }
      else openPalette();
    },
  }[k];
  if (act) { e.preventDefault(); act(); return; }
  // A page's own key on a button (data-hotkey: an agent's Stop is ".", Allow is "A"): the first one showing.
  // Only plain buttons carry one, never a write behind a Confirm.
  const hot = [...document.querySelectorAll("button[data-hotkey]")].find((b) => b.dataset.hotkey === k && !b.disabled && b.getClientRects().length);
  if (hot) { e.preventDefault(); hot.click(); }
});

enhance(document);
setInterval(() => tick(document), 60000);

// ── Search (Ctrl K anywhere; / where the page has no search of its own): a dialog whose list the server
// draws (GET /search?frag=1, src/pages/search.ts) and this swaps in as you type. Focus stays in the
// field; arrows move aria-activedescendant over the rows; Enter opens the one marked. ──
let pal = null;
let palSeq = 0;
let palTimer = 0;
let palAt = 0;
let palFrom = null;
const svgOf = (d, extra) => {
  const ns = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(ns, "svg");
  s.setAttribute("viewBox", "0 0 20 20");
  s.setAttribute("fill", "none");
  s.setAttribute("stroke", "currentColor");
  s.setAttribute("stroke-width", "1.6");
  s.setAttribute("stroke-linecap", "round");
  s.setAttribute("aria-hidden", "true");
  const c = document.createElementNS(ns, "circle");
  c.setAttribute("cx", "9"); c.setAttribute("cy", "9"); c.setAttribute("r", "5.5");
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", d);
  s.append(c, p);
  return s;
};
function keyHint(keys, what) {
  const span = document.createElement("span");
  for (const k of keys) {
    const kbd = document.createElement("kbd");
    kbd.textContent = k;
    span.append(kbd, " ");
  }
  span.append(what);
  return span;
}
function palette() {
  if (pal) return pal;
  const d = document.createElement("dialog");
  d.className = "palette";
  d.setAttribute("aria-label", "Search Dovre");
  const form = document.createElement("form");
  form.className = "pal-in";
  form.method = "get";
  form.action = "/search";
  const input = document.createElement("input");
  input.type = "search";
  input.name = "q";
  input.id = "pal-q";
  input.maxLength = 200;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = "Search, or do something on this page…";
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-controls", "pal-list");
  input.setAttribute("aria-autocomplete", "list");
  const esc = document.createElement("kbd");
  esc.textContent = "Esc";
  form.append(svgOf("m13 13 4 4"), input, esc);
  const list = document.createElement("div");
  list.className = "pal-list";
  list.id = "pal-list";
  list.setAttribute("role", "listbox");
  const foot = document.createElement("div");
  foot.className = "pal-foot";
  foot.append(keyHint(["↑", "↓"], "move"), keyHint(["Enter"], "open"), keyHint(["pr:", "a:", "j:", "w:", "t:", ">"], "one kind"), keyHint(["Esc"], "close"));
  d.append(form, list, foot);
  input.addEventListener("input", () => {
    clearTimeout(palTimer);
    palTimer = setTimeout(palFetch, 90);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      palMark(palAt + (e.key === "ArrowDown" ? 1 : -1));
    }
  });
  // Enter: the marked row; with none (nothing found yet), the full results page.
  form.addEventListener("submit", (e) => {
    const row = palRows()[palAt];
    if (!row) return;
    e.preventDefault();
    palGo(row);
  });
  d.addEventListener("mousemove", (e) => {
    const row = e.target.closest && e.target.closest(".pal-row");
    if (row) {
      const i = palRows().indexOf(row);
      if (i >= 0 && i !== palAt) palMark(i);
    }
  });
  d.addEventListener("click", (e) => {
    if (e.target === d) d.close();
    const row = e.target.closest && e.target.closest(".pal-row");
    if (row && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
      e.preventDefault();
      palGo(row);
    }
  });
  d.addEventListener("close", () => {
    if (palFrom && palFrom.focus) palFrom.focus();
  });
  document.body.append(d);
  pal = d;
  return d;
}
const palRows = () => [...document.querySelectorAll("#pal-list .pal-row")];
function palMark(i) {
  const rows = palRows();
  const input = document.getElementById("pal-q");
  if (!rows.length) { input.removeAttribute("aria-activedescendant"); palAt = 0; return; }
  palAt = (i + rows.length) % rows.length;
  rows.forEach((r, n) => r.setAttribute("aria-selected", String(n === palAt)));
  input.setAttribute("aria-activedescendant", rows[palAt].id);
  rows[palAt].scrollIntoView({ block: "nearest" });
}
// What's gathered answers at once; GHE's own search (issues and PRs across the org) follows once
// typing pauses, keeping the row that's marked.
let palRemote = 0;
async function palFetch(remote) {
  const q = document.getElementById("pal-q").value;
  const seq = remote ? palSeq : ++palSeq;
  clearTimeout(palRemote);
  try {
    const res = await fetch("/search?frag=1&q=" + encodeURIComponent(q) + (remote ? "&remote=1" : ""), { headers: { accept: "text/html" } });
    if (!res.ok || seq !== palSeq) return;
    const doc = new DOMParser().parseFromString(await res.text(), "text/html");
    const fresh = doc.getElementById("pal-list");
    if (!fresh || seq !== palSeq) return;
    const marked = remote ? palRows()[palAt]?.getAttribute("href") : null;
    document.getElementById("pal-list").replaceWith(document.importNode(fresh, true));
    palLocal(q);
    const again = marked ? palRows().findIndex((r) => r.getAttribute("href") === marked) : -1;
    palMark(again >= 0 ? again : remote ? palAt : 0);
    if (!remote && q.trim().length >= 3) palRemote = setTimeout(() => palFetch(true), 450);
  } catch {}
}
// What this page can do (its buttons marked data-cmd, and those with a key of their own), matched on
// what's typed: under "On this page", after the rest when nothing's typed (Enter never presses one
// unasked), first once something is. Choosing one presses it, as a click would: a write behind a
// Confirm still asks. A kind (pr:, a:, …) leaves them out; ">" (things to do) keeps them.
let palCmds = [];
function pageCmds(q) {
  if (/^[a-z]+:/i.test(q.trim())) return [];
  const f = (t) => t.toLowerCase().replace(/\s+/g, " ").trim();
  const want = f(q.replace(/^\s*>/, ""));
  const out = [];
  for (const el of document.querySelectorAll("[data-cmd], button[data-hotkey]")) {
    if (el.disabled || el.closest("dialog") || !el.getClientRects().length) continue;
    const label = (el.dataset.cmd || el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (!label || (want && !f(label).includes(want))) continue;
    out.push({ el, label, key: el.dataset.hotkey, peek: !!el.closest("#peek") });
    if (out.length === 8) break;
  }
  return out;
}
function palLocal(q) {
  const list = document.getElementById("pal-list");
  palCmds = pageCmds(q);
  if (!list || !palCmds.length) return;
  list.querySelector(".pal-empty")?.remove();
  const g = document.createElement("div");
  g.setAttribute("role", "group");
  g.setAttribute("aria-labelledby", "pal-g-here");
  const h = document.createElement("p");
  h.className = "pal-grp";
  h.id = "pal-g-here";
  h.textContent = "On this page";
  g.append(h);
  palCmds.forEach((c, i) => {
    const r = document.createElement("a");
    r.className = "pal-row";
    r.setAttribute("role", "option");
    r.id = "pal-c-" + i;
    r.setAttribute("aria-selected", "false");
    r.href = "#";
    r.dataset.cmdAt = String(i);
    const ic = document.createElement("span");
    ic.className = "pal-ic";
    ic.setAttribute("aria-hidden", "true");
    ic.textContent = "›";
    const t = document.createElement("span");
    t.className = "pal-t";
    t.textContent = c.label;
    r.append(ic, t);
    if (c.peek || c.key) {
      const sub = document.createElement("span");
      sub.className = "pal-s";
      if (c.peek) sub.append("In the preview");
      if (c.key) { const kbd = document.createElement("kbd"); kbd.textContent = c.key; sub.append(c.peek ? " " : "", kbd); }
      r.append(sub);
    }
    g.append(r);
  });
  if (q.trim()) list.prepend(g);
  else list.append(g);
}
function palGo(row) {
  pal.close();
  if (row.dataset.cmdAt) {
    const c = palCmds[Number(row.dataset.cmdAt)];
    if (c && c.el.isConnected) { c.el.focus?.(); c.el.click(); }
    return;
  }
  if (row.target === "_blank") { openNew(row.href); return; }
  going();
  location.href = row.href;
}
function openPalette() {
  if (framed) return;
  const d = palette();
  if (d.open) { d.close(); return; }
  palFrom = document.activeElement;
  const input = document.getElementById("pal-q");
  input.value = "";
  d.showModal();
  input.focus();
  palFetch();
}
document.addEventListener("click", (e) => {
  const btn = e.target.closest && e.target.closest("#search-btn");
  if (!btn || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  openPalette();
});

// ── Chart tips (src/ui/chart.ts): a mark with data-tip shows its values on hover and on focus.
// Lines of plain text (textContent): the values first, strong; the last line says which period. ──
let vtip = null;
function tipShow(t, x, y) {
  if (!vtip) {
    vtip = document.createElement("div");
    vtip.className = "vtip";
    vtip.setAttribute("role", "tooltip");
    document.body.appendChild(vtip);
  }
  vtip.replaceChildren();
  const rows = (t.getAttribute("data-tip") || "").split("\n");
  rows.forEach((line, i) => {
    const el = document.createElement(i < rows.length - 1 ? "strong" : "span");
    el.textContent = line;
    vtip.appendChild(el);
  });
  vtip.hidden = false;
  const r = vtip.getBoundingClientRect();
  vtip.style.left = Math.max(8, Math.min(window.innerWidth - r.width - 8, x + 14)) + "px";
  vtip.style.top = Math.max(8, y - r.height - 12) + "px";
}
const tipHide = () => { if (vtip) vtip.hidden = true; };
document.addEventListener("pointermove", (e) => {
  const t = e.target.closest && e.target.closest("[data-tip]");
  if (t) tipShow(t, e.clientX, e.clientY); else tipHide();
});
document.addEventListener("focusin", (e) => {
  const t = e.target.closest && e.target.closest("[data-tip]");
  if (!t) return;
  const r = t.getBoundingClientRect();
  tipShow(t, r.left + r.width / 2, r.top);
});
document.addEventListener("focusout", tipHide);
document.addEventListener("scroll", tipHide, { passive: true });

// ── A chat box (textarea[data-enter-send]): Enter sends, Shift+Enter is a new line, and so is Enter
// inside an open code block (an odd number of fence lines before the cursor). ──
document.addEventListener("keydown", (e) => {
  const t = e.target;
  if (e.key !== "Enter" || e.shiftKey || e.altKey || e.isComposing || !t.matches || !t.matches("textarea[data-enter-send]")) return;
  const fences = (t.value.slice(0, t.selectionStart).match(/^\s*\x60\x60\x60/gm) || []).length;
  if (fences % 2 === 1 && !e.ctrlKey) return;
  e.preventDefault();
  if (t.value.trim() && t.form) t.form.requestSubmit();
}, true);

// ── A form that saves as I change it (form[data-autosave]: Settings → Look and layout): posted in
// the background, then the page reloads where it is, so a theme or a tab shows at once. Typing in a
// box saves when it loses focus (change), not on every key. ──
document.addEventListener("change", async (e) => {
  const form = e.target.closest && e.target.closest("form[data-autosave]");
  if (!form || form.dataset.saving) return;
  form.dataset.saving = "1";
  try {
    const res = await fetch(form.action, { method: "POST", body: new URLSearchParams(new FormData(form)), redirect: "manual" });
    if (res.type === "opaqueredirect" || res.ok) return location.reload();
    form.requestSubmit();
  } catch {
    form.requestSubmit();
  } finally {
    delete form.dataset.saving;
  }
});

// ── The inspector (the workbench): in a list marked data-peek, a row's own link opens its page beside the list
// on a wide screen. Its main is fetched (same origin only), its ids and live regions made its own, its scripts
// left out; a form in it posts as it would on its page. A modified click, a narrow screen or a failed fetch goes there. ──
const PEEK_MIN = 1100;
const PEEK_REFS = ["for", "form", "aria-labelledby", "aria-describedby", "aria-controls", "list"];
let peekCtl = null;
function peekable(a) {
  if (!a.closest("[data-peek]") || a.closest("#peek")) return false;
  if (!a.matches("a.item, a.name, a[data-peek-link]") || a.target === "_blank" || a.hasAttribute("download")) return false;
  const u = new URL(a.href, location.href);
  return u.origin === location.origin && u.pathname !== location.pathname;
}
function peekOwn(root) {
  const own = (v) => v.split(/\s+/).filter(Boolean).map((x) => "peek-" + x).join(" ");
  for (const el of root.querySelectorAll("[data-live]")) el.removeAttribute("data-live");
  for (const el of root.querySelectorAll("script")) el.remove();
  for (const el of root.querySelectorAll("[id]")) el.id = "peek-" + el.id;
  for (const attr of PEEK_REFS) for (const el of root.querySelectorAll("[" + attr + "]")) el.setAttribute(attr, own(el.getAttribute(attr)));
  for (const el of root.querySelectorAll('a[href^="#"]')) if (el.getAttribute("href").length > 1) el.setAttribute("href", "#peek-" + el.getAttribute("href").slice(1));
}
async function peekOpen(a) {
  const peek = $("peek"), body = $("peek-body");
  if (!peek || !body) return location.assign(a.href);
  peekCtl?.abort();
  const ctl = (peekCtl = new AbortController());
  for (const el of document.querySelectorAll(".peeked")) el.classList.remove("peeked");
  (a.closest("li, tr") || a).classList.add("peeked");
  $("peek-full").href = a.href;
  peek.hidden = false;
  peek.setAttribute("aria-busy", "true");
  document.documentElement.classList.add("peeking");
  try {
    const res = await fetch(a.href, { credentials: "same-origin", signal: ctl.signal, headers: { accept: "text/html" } });
    if (!res.ok || new URL(res.url).origin !== location.origin) throw new Error("not here");
    const main = new DOMParser().parseFromString(await res.text(), "text/html").querySelector("main.page");
    if (!main) throw new Error("no page");
    peekOwn(main);
    if (ctl.signal.aborted) return;
    body.replaceChildren(...[...main.childNodes].map((n) => document.adoptNode(n)));
    body.scrollTop = 0;
    foldDetails(body);
  } catch (err) {
    if (err?.name !== "AbortError") location.assign(a.href);
  } finally {
    if (peekCtl === ctl) peek.removeAttribute("aria-busy");
  }
}
function peekClose() {
  peekCtl?.abort();
  const peek = $("peek");
  if (!peek || peek.hidden) return false;
  peek.hidden = true;
  $("peek-body")?.replaceChildren();
  document.documentElement.classList.remove("peeking");
  for (const el of document.querySelectorAll(".peeked")) el.classList.remove("peeked");
  return true;
}
const peeking = () => document.documentElement.classList.contains("peeking");
const peekRow = (a) => a.closest("li, tr") || a;
/** The rows the preview can show, in order: each row's own link, once, only those drawn. */
function peekRows() {
  const seen = new Set();
  const out = [];
  for (const a of document.querySelectorAll("[data-peek] a[href]")) {
    if (!peekable(a) || !a.getClientRects().length || seen.has(peekRow(a))) continue;
    seen.add(peekRow(a));
    out.push(a);
  }
  return out;
}
function peekStep(by) {
  const all = peekRows();
  if (!all.length) return;
  const at = all.findIndex((a) => peekRow(a).classList.contains("peeked"));
  const i = at < 0 ? 0 : at + by;
  if (i < 0 || i >= all.length) { flash(by > 0 ? "That was the last one" : "That was the first one"); return; }
  all[i].focus({ preventScroll: true });
  all[i].scrollIntoView({ block: "nearest" });
  peekOpen(all[i]);
}
function peekHere() {
  if (innerWidth < PEEK_MIN) { flash("The preview needs a wider window"); return; }
  const all = peekRows();
  if (!all.length) { flash("Nothing here to preview"); return; }
  const on = all.find((a) => peekRow(a).contains(document.activeElement));
  const a = on || all.find((x) => x.getBoundingClientRect().top >= 0) || all[0];
  a.focus({ preventScroll: true });
  peekOpen(a);
}
document.addEventListener("click", (e) => {
  if (e.target.closest?.("#peek-x")) return peekClose();
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || innerWidth < PEEK_MIN) return;
  const a = e.target.closest?.("a[href]");
  if (!a || !peekable(a)) return;
  e.preventDefault();
  arrived(); // not going anywhere: no bar at the top
  peekOpen(a);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.target.closest?.("input, textarea, select, dialog") && peekClose()) e.preventDefault();
});

// ── A filter form (form[data-autofilter], the PR list) goes as soon as a choice changes ──
document.addEventListener("change", (e) => {
  const form = e.target.closest && e.target.closest("form[data-autofilter]");
  if (form && e.target.tagName === "SELECT") form.requestSubmit();
});

// ── Picking a checkout on a new session (select[data-requery]) reloads the page for it, so its
// quick picks show; what's typed in the prompt so far comes along when it's short enough for a link. ──
document.addEventListener("change", (e) => {
  const sel = e.target.closest && e.target.closest("select[data-requery]");
  if (!sel || !sel.form) return;
  const q = new URLSearchParams({ repo: sel.value });
  const typed = sel.form.elements.prompt && sel.form.elements.prompt.value;
  if (typed && typed.length <= 2000) q.set("prompt", typed);
  const m = sel.form.elements.machine && sel.form.elements.machine.value;
  if (m) q.set("machine", m);
  location.assign(location.pathname + "?" + q);
});

// ── A new session (form[data-new-agent]): the Agent picked shows only its own options (#236),
// and what was last started in a checkout (agent, mode, model, effort) comes back for it. Kept in
// this browser only, as a convenience. ──
const PICKS = "u-agent-picks";
function savedPicks() {
  try { return JSON.parse(localStorage.getItem(PICKS) || "{}") || {}; } catch { return {}; }
}
function showHarness(form, h) {
  for (const fs of form.querySelectorAll("fieldset.harness-opts")) {
    const on = fs.dataset.harness === h;
    fs.hidden = !on;
    fs.disabled = !on;
  }
}
document.addEventListener("change", (e) => {
  const sel = e.target.closest && e.target.closest("select[data-harness-pick]");
  if (sel && sel.form) showHarness(sel.form, sel.value);
});
for (const form of document.querySelectorAll("form[data-new-agent]")) {
  const repo = form.elements.repo && form.elements.repo.value;
  const p = repo && savedPicks()[repo];
  const pick = form.elements.harness;
  if (!p || !pick || ![...(pick.options || [])].some((o) => o.value === p.harness)) continue;
  pick.value = p.harness;
  showHarness(form, p.harness);
  const scope = [...form.querySelectorAll("fieldset.harness-opts")].find((fs) => fs.dataset.harness === p.harness) || form;
  for (const k of ["mode", "model", "effort"]) {
    const el = scope.querySelector("select[name=" + k + "]");
    if (el && [...el.options].some((o) => o.value === p[k])) el.value = p[k];
  }
}
document.addEventListener("submit", (e) => {
  const form = e.target;
  if (!form.matches || !form.matches("form[data-new-agent]")) return;
  const d = new FormData(form);
  const repo = d.get("repo");
  if (!repo) return;
  const all = savedPicks();
  delete all[repo];
  all[repo] = { harness: d.get("harness"), mode: d.get("mode"), model: d.get("model"), effort: d.get("effort") || "" };
  try { localStorage.setItem(PICKS, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-50)))); } catch {}
});

// ── A link to /page#id opens that row in place (a <details> closed by default) ──
function openTarget() {
  const el = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (el && el.tagName === "DETAILS") {
    el.open = true;
    el.scrollIntoView({ block: "start" });
  }
}
openTarget();
addEventListener("hashchange", openTarget);

// ── Long pages (an agent session, a PR's files, a chat): stops to move between, marked data-stop="1"
// (a section: your message, a file) or "2" (an item in one: a reply, a hunk, a comment); a rail at
// the right edge with top, previous, where I am, next and latest; an outline of the sections (o).
// A list marked data-follow (a conversation) opens at its latest and stays there while I'm there. ──
function scrollerOf(el) {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === "auto" || o === "scroll") && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}
const viewTop = (sc) => (sc ? sc.getBoundingClientRect().top : 0);
const viewBottom = (sc) => (sc ? sc.getBoundingClientRect().bottom : innerHeight);
function stopsOf(level) {
  const all = [...document.querySelectorAll(level === 1 ? '[data-stop="1"]' : "[data-stop]")];
  return all.filter((el) => el.getClientRects().length && !insideClosed(el));
}
/** The sections, or the items on a page that has no sections. */
const sections = () => { const s1 = stopsOf(1); return s1.length ? s1 : stopsOf(2); };
/** Which stop I'm in: the last one whose start is at or above the top of the view. */
function stopAt(list) {
  let at = -1;
  for (let i = 0; i < list.length; i++) {
    const el = list[i];
    if (el.getBoundingClientRect().top - viewTop(scrollerOf(el)) <= 60) at = i;
    else break;
  }
  return at;
}
function landOn(el) {
  el.scrollIntoView({ block: "start", behavior: smooth() });
  if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
  el.focus({ preventScroll: true });
  el.classList.remove("landed");
  void el.offsetWidth;
  el.classList.add("landed");
  setTimeout(() => el.classList.remove("landed"), 1300);
}
/** One stop on (dir 1) or back (-1); back from the middle of a long one goes to its start. False on a page with none. */
function goStop(dir, level) {
  const list = level === 1 ? sections() : stopsOf(2).length ? stopsOf(2) : stopsOf(1);
  if (!list.length) return false;
  const at = stopAt(list);
  let i = at + dir;
  if (dir < 0 && at >= 0 && list[at].getBoundingClientRect().top - viewTop(scrollerOf(list[at])) < -4) i = at;
  if (i < 0) pageScroller().scrollTo({ top: 0, behavior: smooth() });
  else if (i >= list.length) flash(level === 1 ? "That was the last section" : "That was the last one");
  else landOn(list[i]);
  return true;
}

// Following: open at the latest; after a live update, stay there if I was there.
const followEl = () => document.querySelector("[data-follow]");
function atLatest(f) {
  return f.getBoundingClientRect().bottom <= viewBottom(scrollerOf(f)) + 160;
}
/** Brings the end of the list into view; opening (or following), not past the start of the latest stop (so a long reply reads from its top). */
function toLatest(f, o) {
  const sc = scrollerOf(f);
  const stops = [...f.querySelectorAll("[data-stop]")];
  const last = stops[stops.length - 1];
  let dy = f.getBoundingClientRect().bottom - viewBottom(sc) + 16;
  if (o.opening && last) dy = Math.min(dy, last.getBoundingClientRect().top - viewTop(sc) - 12);
  if (dy > 0) (sc || window).scrollBy({ top: dy, behavior: o.smooth ? smooth() : "auto" });
}
function toEnd() {
  const f = followEl();
  if (f) toLatest(f, { smooth: true });
  else scrollTo({ top: document.documentElement.scrollHeight, behavior: smooth() });
  railNew(false);
}
function followState() {
  const f = followEl();
  return f ? { at: atLatest(f), height: f.getBoundingClientRect().height } : null;
}
function followAfter(was) {
  const f = followEl();
  if (!f || !was) return railUpdate();
  // Following a growing answer stops once its top reaches the top of the view: a long one reads from its start.
  if (was.at) toLatest(f, { opening: true });
  else if (f.getBoundingClientRect().height > was.height + 4) { railNew(true); pillShow(f, true); }
  railUpdate();
}

// The rail.
let rail = null;
let railAt = null;
let railEnd = null;
function railBuild() {
  rail?.remove();
  rail = null;
  // A page that fills the screen (data-scroller) has no rail: it would sit over its content. Its keys still work.
  if (framed || document.querySelector("[data-scroller]") || !document.querySelector("[data-stop]")) return;
  rail = document.createElement("nav");
  rail.className = "rail";
  rail.setAttribute("aria-label", "Move through this page");
  const button = (cls, text, title, act) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.textContent = text;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.addEventListener("click", act);
    rail.append(b);
    return b;
  };
  button("rail-b", "⤒", "To the top (g g)", () => scrollTo({ top: 0, behavior: smooth() }));
  button("rail-b", "↑", "Previous section ([)", () => goStop(-1, 1));
  railAt = button("rail-b rail-at", "", "Sections on this page (o)", showOutline);
  button("rail-b", "↓", "Next section (])", () => goStop(1, 1));
  railEnd = button("rail-b rail-end", "⤓", followEl() ? "To the latest (G)" : "To the bottom (G)", toEnd);
  document.body.append(rail);
  railUpdate();
}
function railUpdate() {
  if (!rail) return;
  rail.hidden = document.documentElement.scrollHeight < innerHeight * 1.5;
  const list = sections();
  const at = stopAt(list);
  railAt.textContent = (at < 0 ? "–" : at + 1) + "/" + list.length;
  const f = followEl();
  if (f && atLatest(f)) railNew(false);
}
function railNew(on) {
  if (!railEnd) return;
  railEnd.classList.toggle("new", on);
  railEnd.title = on ? "Something new below (G)" : followEl() ? "To the latest (G)" : "To the bottom (G)";
}
let railFrame = 0;
addEventListener("scroll", () => {
  if (railFrame) return;
  railFrame = requestAnimationFrame(() => { railFrame = 0; railUpdate(); });
}, { passive: true });
addEventListener("resize", () => railUpdate());

// The outline: the sections, the one I'm in marked; j / k or arrows move, Enter jumps.
function showOutline() {
  const list = sections();
  if (!list.length) return;
  const d = document.createElement("dialog");
  d.className = "outline";
  const box = document.createElement("div");
  box.className = "outline-box";
  const h = document.createElement("h2");
  h.textContent = document.querySelector('[data-stop="1"]') ? "Sections" : "On this page";
  const ol = document.createElement("ol");
  const at = stopAt(list);
  list.forEach((el, i) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = (el.dataset.stopLabel || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120) || "…";
    if (i === at) b.setAttribute("aria-current", "true");
    b.addEventListener("click", () => { d.close(); landOn(el); });
    li.append(b);
    ol.append(li);
  });
  box.append(h, ol);
  d.append(box);
  d.addEventListener("close", () => d.remove());
  d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
  d.addEventListener("keydown", (e) => {
    const all = [...ol.querySelectorAll("button")];
    const i = all.indexOf(document.activeElement);
    const by = e.key === "j" || e.key === "ArrowDown" ? 1 : e.key === "k" || e.key === "ArrowUp" ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    all[Math.min(all.length - 1, Math.max(0, i + by))]?.focus();
  });
  document.body.append(d);
  d.showModal();
  const current = ol.querySelector("[aria-current]") || ol.querySelector("button");
  current?.focus();
  current?.scrollIntoView({ block: "nearest" });
}

// Something new below while I'm reading further up, where there's no rail (the pane): a pill to the latest.
let pill = null;
function pillShow(f, on) {
  if (rail) return;
  if (on && !pill) {
    pill = document.createElement("button");
    pill.type = "button";
    pill.className = "new-pill";
    pill.textContent = "New messages ↓";
    pill.addEventListener("click", () => { toEnd(); pillShow(null, false); });
  }
  if (!pill) return;
  if (on) (scrollerOf(f) || f.parentElement).append(pill);
  pill.hidden = !on;
}
let keptFrame = 0;
document.addEventListener("scroll", () => {
  if (keptFrame) return;
  keptFrame = requestAnimationFrame(() => {
    keptFrame = 0;
    const f = followEl();
    const end = f ? atLatest(f) : true;
    if (end && pill && !pill.hidden) pill.hidden = true;
  });
}, { capture: true, passive: true });

// Opening: a conversation at its latest (unless the address points somewhere), then the rail.
{
  const f = followEl();
  if (f && !location.hash) toLatest(f, { opening: true });
  railBuild();
}

// ── SQL completion in a query box (textarea[data-schema], a pack's: Data): tables and columns from the
// database's schema (names only) at the URL the box names, fetched once when the box is first focused. A
// strip under the box: Tab or Enter takes the marked one, Up and Down move the mark, Esc closes. ──
const SQL_WORDS = ["SELECT", "FROM", "WHERE", "JOIN", "LEFT JOIN", "INNER JOIN", "ON", "AND", "OR", "NOT", "NULL", "IS NULL", "IS NOT NULL", "LIKE", "IN", "BETWEEN", "AS", "GROUP BY", "ORDER BY", "HAVING", "DISTINCT", "TOP", "COUNT(*)", "DESC", "ASC", "UNION", "EXISTS", "CASE", "WHEN", "THEN", "ELSE", "END"];
const sqlSchemas = new Map();
function sqlSchema(url) {
  if (!sqlSchemas.has(url)) {
    sqlSchemas.set(url, fetch(url, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => (j && Array.isArray(j.tables) ? j.tables : null))
      .catch(() => null));
  }
  return sqlSchemas.get(url);
}
/** A name as T-SQL wants it: bare when it can be, else in brackets. */
const sqlName = (s) => (/^[A-Za-z_][\w$#@]*$/.test(s) ? s : "[" + s.replace(/]/g, "]]") + "]");
const sqlBare = (s) => s.replace(/^\[|\]$/g, "").toLowerCase();
const SQL_NOT_ALIAS = /^(where|join|on|left|right|inner|outer|cross|full|group|order|with|union|having|as)$/i;
/** The tables a query names after FROM and JOIN: by alias, by table name, by schema.table. */
function sqlTablesIn(text, tables) {
  const out = new Map();
  for (const m of text.matchAll(/\b(?:from|join)\s+([\w$#@.\[\]]+)(?:\s+(?:as\s+)?([A-Za-z_]\w*))?/gi)) {
    const parts = m[1].split(".").map(sqlBare);
    const t = tables.find(([name]) => {
      const p = name.toLowerCase().split(".");
      return parts.length > 1 ? p[0] === parts[parts.length - 2] && p[1] === parts[parts.length - 1] : p[1] === parts[0];
    });
    if (!t) continue;
    out.set(t[0].toLowerCase(), t);
    out.set(t[0].toLowerCase().split(".")[1], t);
    if (m[2] && !SQL_NOT_ALIAS.test(m[2])) out.set(m[2].toLowerCase(), t);
  }
  return out;
}
/** What fits the word before the caret: after a dot, that table's columns (or that schema's tables); else columns, tables, words. */
function sqlSuggest(text, word, tables) {
  const named = sqlTablesIn(text, tables);
  const out = [];
  const add = (label, insert, hint) => {
    if (out.length < 8 && !out.some((x) => x.insert === insert)) out.push({ label, insert, hint });
  };
  const dot = word.lastIndexOf(".");
  if (dot >= 0) {
    const head = sqlBare(word.slice(0, dot).split(".").pop() || "");
    const tail = sqlBare(word.slice(dot + 1));
    const t = named.get(head);
    if (t) for (const [c, ty] of t[1]) if (c.toLowerCase().startsWith(tail)) add(c, sqlName(c), ty);
    for (const [name] of tables) {
      const [s, n] = name.split(".");
      if (s.toLowerCase() === head && n.toLowerCase().startsWith(tail)) add(name, sqlName(n), "table");
    }
    return { from: dot + 1, list: out };
  }
  const w = sqlBare(word);
  const full = (name) => name.split(".").map(sqlName).join(".");
  for (const t of new Set(named.values())) for (const [c, ty] of t[1]) if (c.toLowerCase().startsWith(w)) add(c, sqlName(c), ty);
  for (const [name] of tables) if (name.toLowerCase().split(".")[1].startsWith(w)) add(name, full(name), "table");
  for (const k of SQL_WORDS) if (k.toLowerCase().startsWith(w) && k.toLowerCase() !== w) add(k, k, "");
  for (const [name] of tables) if (name.toLowerCase().split(".")[1].includes(w)) add(name, full(name), "table");
  return { from: 0, list: out };
}
function sqlComplete(box) {
  if (box.dataset.sqlOn) return;
  box.dataset.sqlOn = "1";
  const strip = document.createElement("ul");
  strip.className = "sqlc";
  strip.hidden = true;
  strip.setAttribute("role", "listbox");
  strip.setAttribute("aria-label", "Suggestions");
  box.after(strip);
  let tables = null;
  let list = [];
  let mark = 0;
  let span = null;
  sqlSchema(box.dataset.schema).then((t) => (tables = t));
  const close = () => {
    strip.hidden = true;
    list = [];
  };
  const take = () => {
    const s = list[mark];
    if (s && span) box.setRangeText(s.insert, span[0], span[1], "end");
    close();
  };
  const draw = () => {
    strip.replaceChildren(...list.map((s, i) => {
      const li = document.createElement("li");
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(i === mark));
      if (i === mark) li.className = "on";
      li.textContent = s.label;
      if (s.hint) {
        const k = document.createElement("span");
        k.className = "k";
        k.textContent = s.hint;
        li.append(k);
      }
      li.addEventListener("mousedown", (e) => {
        e.preventDefault();
        mark = i;
        take();
      });
      return li;
    }));
    strip.hidden = !list.length;
  };
  box.addEventListener("input", () => {
    const at = box.selectionStart;
    if (!tables || at !== box.selectionEnd) return close();
    const m = /[\w$#@.\[\]]*$/.exec(box.value.slice(0, at));
    const word = m ? m[0] : "";
    if (!word || (word.length < 2 && !word.includes("."))) return close();
    const r = sqlSuggest(box.value, word, tables);
    // Nothing to offer when the word already is the one suggestion.
    if (!r.list.length || (r.list.length === 1 && r.list[0].insert.toLowerCase() === word.slice(r.from).toLowerCase())) return close();
    list = r.list;
    mark = 0;
    span = [at - word.length + r.from, at];
    draw();
  });
  box.addEventListener("keydown", (e) => {
    if (strip.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      mark = (mark + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length;
      draw();
    } else if ((e.key === "Tab" || e.key === "Enter") && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      take();
    } else if (e.key === "Escape") {
      // The strip closes; the box keeps the focus.
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  });
  box.addEventListener("blur", () => setTimeout(close, 120));
}
document.addEventListener("focusin", (e) => {
  if (e.target.matches?.("textarea[data-schema]")) sqlComplete(e.target);
});

// ── The docks (src/html.ts): the packs', each a panel at the bottom right holding its /…/dock pages
// in a frame. Whether one is open, and on which page, lasts as long as this window (sessionStorage),
// so it stays put while I move between pages. One is open at a time. ──
/** A pack's dock (data-dock on the page, src/html.ts): its pages are /<id>/dock…, a plain path. */
const packDock = (pack, title, letter) => {
  const home = "/" + pack + "/dock";
  return { id: "dock-" + pack, key: "u-dock-" + pack, title: title || pack, home, topic: pack, letter: /^[A-Z]$/.test(letter || "") ? letter : undefined, ok: { test: (src) => (src === home || src.startsWith(home + "/") || src.startsWith(home + "#")) && /^\/[\w\-./:@%]*(#[\w-]+)?$/.test(src) && !src.includes("..") && !src.includes("//") } };
};
const DOCKS = [...document.querySelectorAll("[data-dock]")].map((el) => packDock(el.id.replace(/^dock-/, ""), el.dataset.dockTitle, el.dataset.dockKey));
/** A pack's dock its own letter (the server keeps it to one dock, and off the page's own keys). */
const DOCK_KEYS = Object.fromEntries(DOCKS.filter((d) => d.letter).map((d) => [d.letter, d.id]));
const dockOf = (id) => DOCKS.find((d) => d.id === id);
function dockState(d) {
  try { return JSON.parse(sessionStorage.getItem(d.key) || "{}"); } catch { return {}; }
}
function dockSave(d, change) {
  try { sessionStorage.setItem(d.key, JSON.stringify({ ...dockState(d), ...change })); } catch {}
}
const dockFrame = (d) => $(d.id + "-panel")?.querySelector("iframe");
/** How big the docks are, on this browser: the corner dragged to a size, or wide (the pane's ⤢). */
const DOCK_SIZE = "u-dock-size";
function dockSize() {
  try { return JSON.parse(localStorage.getItem(DOCK_SIZE) || "{}") || {}; } catch { return {}; }
}
function dockSizeSave(s) {
  try { localStorage.setItem(DOCK_SIZE, JSON.stringify(s)); } catch {}
  dockSizeShow();
}
function dockSizeShow() {
  const s = dockSize();
  for (const d of DOCKS) {
    const panel = $(d.id + "-panel");
    if (!panel) continue;
    $(d.id)?.classList.toggle("wide", !!s.wide);
    for (const [k, v] of [["--dock-w", s.w], ["--dock-h", s.h]]) v ? panel.style.setProperty(k, Math.round(v) + "px") : panel.style.removeProperty(k);
  }
}
/** The panel's top-left corner: drag it to resize (the panel stays put at the bottom right); a double click sets it back. */
function dockGrip(d, panel) {
  const grip = document.createElement("div");
  grip.className = "tdock-grip";
  grip.title = "Drag to resize · double-click for the usual size";
  grip.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const r = panel.getBoundingClientRect();
    const from = { x: e.clientX, y: e.clientY, w: r.width, h: r.height };
    $(d.id)?.classList.add("resizing");
    const move = (m) => {
      const w = Math.max(320, Math.min(innerWidth - 36, from.w + from.x - m.clientX));
      const h = Math.max(320, Math.min(innerHeight - 96, from.h + from.y - m.clientY));
      $(d.id)?.classList.remove("wide");
      panel.style.setProperty("--dock-w", Math.round(w) + "px");
      panel.style.setProperty("--dock-h", Math.round(h) + "px");
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      $(d.id)?.classList.remove("resizing");
      const now = panel.getBoundingClientRect();
      dockSizeSave({ w: now.width, h: now.height });
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up, { once: true });
    grip.addEventListener("pointercancel", up, { once: true });
  });
  grip.addEventListener("dblclick", () => dockSizeSave({}));
  return grip;
}
const dockIsOpen = (d) => !framed && !!$(d.id + "-panel") && !$(d.id + "-panel").hidden;
const openDock = () => DOCKS.find(dockIsOpen);
/** Into a dock: its writing box when it has one, else the frame. */
function dockFocus(frame) {
  if (!frame) return;
  // On a touch screen opening the pane doesn't pop the keyboard up (and pan the page): a tap in the box does.
  if (matchMedia("(pointer: coarse)").matches) return;
  frame.focus();
  try { frame.contentDocument?.querySelector("textarea")?.focus(); } catch {}
}
function dockOpen(d, open, focus) {
  if (framed) {
    if (!open) parent.postMessage({ dock: "close" }, location.origin);
    return;
  }
  const panel = d && $(d.id + "-panel");
  const button = d && $(d.id + "-btn");
  if (!panel || !button) return;
  if (open) for (const o of DOCKS) if (o !== d && dockIsOpen(o)) dockOpen(o, false, false);
  let frame = dockFrame(d);
  if (open && !frame) {
    frame = document.createElement("iframe");
    frame.title = d.title;
    const src = dockState(d).src || "";
    frame.src = d.ok.test(src) ? src : d.home;
    if (focus) frame.addEventListener("load", () => dockFocus(frame), { once: true });
    panel.append(dockGrip(d, panel), frame);
  } else if (open && panel.hidden && frame) {
    // It missed what changed while it was closed.
    try { frame.contentWindow.dispatchEvent(new CustomEvent("u-change", { detail: ["snapshot", ...(d.topic ? [d.topic] : [])] })); } catch {}
  }
  panel.hidden = !open;
  button.setAttribute("aria-expanded", String(open));
  $(d.id)?.classList.toggle("open", open);
  dockSave(d, { open });
  if (focus) open ? dockFocus(frame) : button.focus();
}
function dockRestore() {
  if (!framed) for (const d of DOCKS) if (dockState(d).open) dockOpen(d, true, false);
}
/** A change the server announced: a dock's page swaps its live regions the way any page does. */
function dockChange(topics) {
  for (const d of DOCKS) {
    const frame = dockFrame(d);
    if (!frame || !dockIsOpen(d)) continue;
    try { frame.contentWindow.dispatchEvent(new CustomEvent("u-change", { detail: topics })); } catch {}
  }
}
/** A pack dock's letter: that dock opened, or focused when it's open; from inside a dock, its page asks the one around it to close it. */
function dockKey(k) {
  if (framed) return parent.postMessage({ dock: "key", key: k }, location.origin);
  const d = dockOf(DOCK_KEYS[k]);
  if (!d) return;
  // Open but I'm on the page: into it. From inside it the key closes it (the message handler below).
  if (dockIsOpen(d)) return dockFocus(dockFrame(d));
  dockOpen(d, true, true);
}
if (framed) {
  const own = /^\/([a-z][a-z0-9-]*)\/dock(\/|$)/.exec(location.pathname);
  const mine = DOCKS.find((d) => location.pathname.startsWith(d.home)) || (own ? packDock(own[1]) : undefined);
  if (mine) dockSave(mine, { src: location.pathname + (mine.topic ? location.hash : "") });
  addEventListener("u-change", (e) => {
    lastEvent = Date.now();
    const topics = Array.isArray(e.detail) ? e.detail : [];
    if (topics.some((t) => wanted.includes(t))) later(150);
  });
  document.addEventListener("click", (e) => {
    if (e.target.closest?.("[data-dock-close]")) return dockOpen(mine, false, true);
    if (e.target.closest?.("[data-dock-wide]")) return parent.postMessage({ dock: "wide" }, location.origin);
    // Out to a full page: the dock closes behind it.
    if (mine && e.target.closest?.('a[target="_top"]')) dockSave(mine, { open: false });
  });
} else {
  // Before the "going somewhere" bar sees the click: the button opens the panel, it goes nowhere.
  document.addEventListener("click", (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const d = DOCKS.find((x) => e.target.closest?.("#" + x.id + "-btn"));
    if (!d) return;
    e.preventDefault();
    dockOpen(d, !dockIsOpen(d), true);
  }, true);
  addEventListener("message", (e) => {
    if (e.origin !== location.origin) return;
    const from = DOCKS.find((x) => e.source === dockFrame(x)?.contentWindow);
    if (!from) return;
    if (e.data?.dock === "close") dockOpen(from, false, true);
    // Bigger or smaller: wide, or back to the size it had.
    else if (e.data?.dock === "wide") dockSizeSave({ ...dockSize(), wide: !dockSize().wide });
    // Its own key from inside a dock closes it; another dock's opens that one.
    else if (e.data?.dock === "key" && DOCK_KEYS[e.data.key]) DOCK_KEYS[e.data.key] === from.id ? dockOpen(from, false, true) : dockKey(e.data.key);
  });
  dockSizeShow();
  dockRestore();
}

`;

export const SCRIPT_PATH = `/assets/app.${hashOf(SCRIPT)}.js`;
