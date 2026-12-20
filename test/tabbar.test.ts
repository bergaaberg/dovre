/** The phone's tab bar (src/html.ts): Today, the tabs the nav marks (three at most), and More. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type NavItem, shell } from "../src/html.ts";

const nav: NavItem[] = [
  { href: "/", title: "Today", icon: "home" },
  { href: "/prs", title: "Pull requests", icon: "pr", group: "Code" },
  { href: "/a", title: "A", icon: "inbox", tab: true, count: 3, hot: true },
  { href: "/b", title: "B", icon: "alert", tab: true },
  { href: "/c", title: "C", icon: "alert", tab: true },
  { href: "/d", title: "D", icon: "alert", tab: true },
  { href: "/settings", title: "Settings", icon: "gear", group: "You" },
];
const page = (current: string, items = nav) => String(shell({ title: "t", frame: { operator: "me", nav: items }, current, body: "" }));
const bar = (out: string) => out.match(/<nav class="tabbar"[\s\S]*?<\/nav>/)?.[0] ?? "";

test("the bar holds Today and the first three marked tabs, with their counts, then More", () => {
  const b = bar(page("/"));
  const hrefs = [...b.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(hrefs, ["/", "/a", "/b", "/c"]);
  assert.match(b, /<b class="hot">3<\/b>/);
  assert.match(b, /id="tab-more"[^>]*aria-controls="side-sheet"/);
  assert.match(b, /<a href="\/"\s*aria-current="page"/);
});

test("on a page that isn't a tab, More is the one lit; on a tab, it isn't", () => {
  assert.match(bar(page("/prs")), /id="tab-more" class="on"/);
  assert.doesNotMatch(bar(page("/b")), /class="on"/);
  assert.match(bar(page("/b")), /<a href="\/b" aria-current="page"/);
});

test("with no marked tabs there's no bar, and the header's menu button stays", () => {
  const out = page("/", nav.map(({ tab: _, ...p }) => p));
  assert.equal(bar(out), "");
  assert.match(out, /id="side-menu"/);
});

test("the More sheet leaves out what the bar holds: tabs marked, a group of only tabs marked whole", () => {
  const items: NavItem[] = [
    { href: "/", title: "Today", icon: "home" },
    { href: "/prs", title: "Pull requests", icon: "pr", group: "Code" },
    { href: "/a", title: "A", icon: "inbox", group: "Ops", tab: true },
    { href: "/b", title: "B", icon: "alert", group: "Ops", tab: true },
  ];
  const out = page("/", items);
  assert.match(out, /<div class="side-sheet" id="side-sheet">/);
  assert.match(out, /<a href="\/a" title="A" class="is-tab"/);
  assert.match(out, /<a href="\/prs" title="Pull requests">/);
  assert.match(out, /class="side-g all-tabs"><p class="side-h">Ops/);
  assert.match(out, /class="side-g"><p class="side-h">Code/);
});

test("on the phone a dock is a sheet that fits above the keyboard, and opening it doesn't pop the keyboard up", async () => {
  const { STYLE } = await import("../src/ui/style.ts");
  const { SCRIPT } = await import("../src/ui/app.js.ts");
  assert.match(page("/"), /<meta name="viewport" content="[^"]*interactive-widget=resizes-content/, "the layout shrinks with the keyboard, so fixed things don't pan");
  const phone = STYLE.slice(STYLE.indexOf("@media (max-width: 560px) {\n  .docks"));
  assert.match(phone, /\.tdock-panel \{ position: fixed; top: [^}]*bottom: [^}]*height: auto/, "pinned to the visible edges, not a height that runs off the top");
  // Only while the keyboard is up: a box focused on open with the keyboard down (Android's autofocus) hides nothing.
  assert.match(STYLE, /html\.kb :is\(\.tabbar, \.docks\) \{ display: none; \}/);
  assert.doesNotMatch(STYLE, /:focus\) :is\(\.tabbar/);
  assert.match(SCRIPT, /classList\.toggle\("kb", typing\(document\.activeElement\) && h < tallest \* 0\.8\)/);
  assert.match(SCRIPT, /function dockFocus\(frame\) \{\n  if \(!frame\) return;\n[^\n]*\n  if \(matchMedia\("\(pointer: coarse\)"\)\.matches\) return;/);
});

test("on the phone the bar never takes a short page's spare height, and a bare row's end keeps its words", async () => {
  const { STYLE } = await import("../src/ui/style.ts");
  const narrow = STYLE.slice(STYLE.indexOf("@media (max-width: 900px) {\n  /* Two rows"));
  assert.match(narrow, /\.shell \{ grid-template-columns: minmax\(0, 1fr\); grid-template-rows: auto minmax\(0, 1fr\); \}/);
  assert.match(STYLE, /\.item\.bare \{ grid-template-columns: minmax\(0, 1fr\) fit-content\(50%\); \}/, "no empty lead column squeezing the end");
  assert.doesNotMatch(STYLE, /\.item\.bare > \.end \{[^}]*overflow-wrap: anywhere/, "an end wrapped letter by letter");
  assert.match(narrow, /\.topbar-in:has\(\.place-tabs\) \.topbar-place \{ display: none; \}/, "no duplicate place name beside tabs on phones");
  const phone = STYLE.slice(STYLE.indexOf("@media (max-width: 600px) {"));
  assert.match(phone, /\.glance \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(phone, /\.brief h1 \{ font-size: 24px;/);
  assert.match(phone, /\.card \{ padding: 12px 14px; \}/);
});

test("4-loop nav order, data-loop landmarks, More disclosure, and g 1-4 loop shortcuts", async () => {
  const { SCRIPT } = await import("../src/ui/app.js.ts");
  const loopNav: NavItem[] = [
    { href: "/", title: "Today", icon: "home" },
    { href: "/prs", title: "Pull requests", icon: "pr", group: "Code" },
    { href: "/agents", title: "Agents", icon: "spark", group: "Agents" },
    { href: "/tasks", title: "Tasks", icon: "tasks", group: "Plan" },
    { href: "/apps", title: "Apps", icon: "layers", group: "Ops" },
    { href: "/stats", title: "Stats", icon: "chart", place: "more", order: 10 },
    { href: "/terminal", title: "Terminal", icon: "agents", group: "Agents", place: "more", order: 20 },
    { href: "/settings", title: "Settings", icon: "gear", group: "You" },
  ];
  const home = page("/", loopNav);
  // The full menu (the phone's sheet), after the rail's places.
  const menu = home.slice(home.indexOf('id="side-nav"'));
  const pos = (needle: string) => menu.indexOf(needle);
  assert.ok(pos('data-loop="1"') > 0);
  assert.ok(pos('data-loop="1"') < pos('data-loop="2"'), "Loop 1 (Today) precedes Loop 2 (Work/Plan)");
  assert.ok(pos('data-loop="2"') < pos('data-loop="3"'), "Loop 2 precedes Loop 3 (Apps/Ops)");
  assert.ok(pos('data-loop="3"') < pos('data-loop="4"'), "Loop 3 precedes Loop 4 (Code & Agents)");
  assert.ok(pos('title="Tasks"') < pos('title="Apps"') && pos('title="Apps"') < pos('title="Pull requests"') && pos('title="Pull requests"') < pos('title="Agents"'));

  assert.match(home, /<details class="side-more"><summary class="side-h">More <span class="cnt">2<\/span><\/summary>/);
  assert.match(home, /<details class="side-more"[\s\S]*href="\/stats"[\s\S]*href="\/terminal"/);
  const onStats = page("/stats", loopNav);
  assert.match(onStats, /<details class="side-more" open>/);

  assert.ok(SCRIPT.includes(`["g 1–4", `), "help lists g 1-4 loop shortcuts");
  assert.match(SCRIPT, /\^\[1-4\]\$\/\.test\(k\)/);
  assert.match(SCRIPT, /u-fold:/);
});

test("the rail holds four places, each the first of its pages, and the top bar the place's pages as tabs", async () => {
  const { placesOf } = await import("../src/html.ts");
  const nav: NavItem[] = [
    { href: "/", title: "Today", icon: "home" },
    { href: "/prs", title: "Pull requests", icon: "pr", group: "Code", order: 10, count: 3, hot: true },
    { href: "/deploys", title: "Deploys", icon: "rocket", group: "Code", order: 20 },
    { href: "/agents", title: "Agents", icon: "spark", group: "Agents", count: 2 },
    { href: "/tasks", title: "Tasks", icon: "tasks", group: "Plan" },
    { href: "/shop", title: "Shop", icon: "layers", group: "Shop's own" },
    { href: "/stats", title: "Stats", icon: "chart", place: "more", order: 10 },
    { href: "/settings", title: "Settings", icon: "gear", group: "You" },
  ];
  const places = placesOf(nav);
  assert.deepEqual(places.map((p) => [p.id, p.href, p.pages.map((x) => x.href)]), [
    ["now", "/", ["/", "/stats"]],
    ["flow", "/tasks", ["/tasks", "/agents"]],
    ["apps", "/shop", ["/shop"]],
    ["code", "/prs", ["/prs", "/deploys"]],
  ]);
  assert.equal(places[3]!.count, 3);
  assert.equal(places[3]!.hot, true);
  assert.equal(places[1]!.hot, false, "a count without hot isn't waiting on me");

  const onPr = page("/prs/acme/web/1", nav);
  assert.match(onPr, /<div class="places" data-live id="places"><a href="\/" title="Now">/);
  assert.match(onPr, /<a href="\/prs" title="Code" aria-current="true">[\s\S]*?<b class="hot">3<\/b><\/a>/);
  assert.match(onPr, /<strong class="topbar-place">Code<\/strong><nav class="place-tabs" aria-label="Code"><a href="\/prs" aria-current="page">Pull requests<b class="hot">3<\/b><\/a><a href="\/deploys">Deploys<\/a><\/nav>/);
  // Settings is in no place: the bar shows You's pages, the rail marks none.
  const onSettings = page("/settings", nav);
  assert.doesNotMatch(onSettings.slice(onSettings.indexOf('id="places"'), onSettings.indexOf("</div>", onSettings.indexOf('id="places"'))), /aria-current/);
  assert.doesNotMatch(onSettings, /class="topbar-place"/);
  // A pack's page title is escaped in the bar like everywhere else.
  const hostile = page("/x", [...nav, { href: "/x", title: '<img src=x onerror=alert(1)>', group: "Ops" }, { href: "/y", title: "Y", group: "Ops" }]);
  assert.doesNotMatch(hostile, /<img src=x/);
  assert.match(hostile, /&lt;img src=x onerror=alert\(1\)&gt;<\/a>/);
});

test("the inspector: lists opt in, the shell holds it, and the script only opens this app's own pages in it", async () => {
  const { SCRIPT } = await import("../src/ui/app.js.ts");
  const out = page("/agents");
  assert.match(out, /<aside class="peek" id="peek" aria-label="Preview" hidden>/);
  assert.match(out, /<button type="button" class="peek-x" id="peek-x"[^>]*aria-label="Close the preview"[^>]*>/);
  // A pack session has no inspector (nor search or sync).
  const session = String(shell({ title: "t", frame: { operator: "me", nav, session: { name: "Pack", home: "/p" } }, current: "/p", body: "" }));
  assert.doesNotMatch(session, /id="peek"/);
  assert.match(SCRIPT, /u\.origin === location\.origin && u\.pathname !== location\.pathname/, "only this app's pages, never the one I'm on");
  assert.match(SCRIPT, /new URL\(res\.url\)\.origin !== location\.origin/, "a redirect elsewhere goes there instead");
  assert.match(SCRIPT, /for \(const el of root\.querySelectorAll\("script"\)\) el\.remove\(\);/, "the peeked page's scripts are left out");
  assert.match(SCRIPT, /el\.removeAttribute\("data-live"\)/, "its live regions don't fight the page's");
});
