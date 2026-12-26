import { html, shell } from "../html.ts";
import { safeUrl } from "../pages/parts.ts";
import { icon, type Child } from "../ui/kit.ts";
import { plain, type Row, type View } from "./model.ts";
import { jumps } from "./navigation.ts";

const ridge = html`<svg class="cx-ridge" aria-hidden="true" viewBox="0 0 360 130" preserveAspectRatio="xMaxYMid meet">
<circle cx="258" cy="39" r="21" fill="#d99554" opacity=".52"/>
<g fill="currentColor">
<path opacity=".12" d="M0 114L47 90L79 92L126 48L140 56L174 28L209 56L228 49L269 83L323 53L360 73V114Z"/>
<path opacity=".24" d="M33 114L93 92L132 79L153 82L203 54L219 61L241 56L295 86L336 73L360 76V114Z"/>
<path opacity=".46" d="M86 114L175 95L223 98L303 67L324 76L360 52V114Z"/>
<path opacity=".85" d="M167 114L266 104L321 86L360 91V114Z"/>
</g></svg>`;

export function canaryPage(views: Map<string, View>, v: View, terminal: boolean, invalid = false) {
  const href = (q: string, cli = terminal) => safeUrl("/?" + new URLSearchParams({ q, mode: cli ? "terminal" : "workspace" }));
  const link = (command: string, label: Child, active = false, cli = terminal) =>
    html`<a href="${href(command, cli)}"${active ? html` aria-current="page"` : ""}>${label}</a>`;
  const destinations = [...new Set([...jumps.keys(), ...views.keys()])].map(cmd => views.get(cmd)!);
  const jumpKeys = [...jumps].map(([cmd, key]) => html`<span><kbd>${key}</kbd> ${views.get(cmd)?.title}</span>`);
  const dialogs = html`
    <dialog id="cx-jump" aria-label="Go to a page or command"><div>
      <div class="cx-tools">${icon("search")}<input type="search" aria-label="Find a page or command" role="combobox"
        aria-controls="cx-results" aria-expanded="true" placeholder="Find a page or command…" autocomplete="off" autofocus>
        <button type="button" aria-label="Close search">Esc</button></div>
      <div id="cx-results" role="listbox" aria-label="Destinations">
        ${destinations.map(({ title, command }, i) => html`<a role="option" tabindex="-1" id="cx-opt-${i}" data-command="${command}"
          data-jump="${jumps.get(command) ?? ""}" href="${href(command)}"><span>${title}<small>dovre ${command}</small></span>
          ${jumps.has(command) ? html`<kbd>g ${jumps.get(command)}</kbd>` : ""}</a>`)}
      </div>
      <p role="status" hidden>No matches. Try a pack name or task ID.</p>
    </div></dialog>
    <dialog id="cx-keys" aria-labelledby="cx-key-title"><div>
      <div class="cx-tools"><h2 id="cx-key-title">Keyboard shortcuts</h2><button type="button" aria-label="Close shortcuts">Esc</button></div>
      <p><kbd>⌘ K</kbd> or <kbd>Ctrl K</kbd> Find a page or command</p>
      <p><kbd>Ctrl .</kbd> Switch workspace and terminal</p>
      <p><kbd>↑</kbd> <kbd>↓</kbd> Search results or command history</p>
      <p><kbd>Tab</kbd> Complete a unique command</p>
      <p><kbd>Esc</kbd> Close a dialog or leave the prompt</p>
      <label><input type="checkbox" checked> Enable single-key shortcuts outside text fields</label>
      <p><kbd>j</kbd> <kbd>k</kbd> Next or previous link · <kbd>Enter</kbd> Open</p>
      <p><kbd>/</kbd> Search or focus prompt · <kbd>?</kbd> Shortcuts</p>
      <p>Press <kbd>g</kbd> then a letter</p><div class="cx-jumps">${jumpKeys}</div>
    </div></dialog>
    <div id="cx-prefix" class="cx-jumps" role="status" hidden><b>Go to</b>${jumpKeys}</div>`;
  const row = (r: Row) => {
    const content = html`${r.icon ? icon(r.icon) : ""}<span>${r.title}<small>${r.note}</small></span>`;
    return r.command ? link(r.command, content, v.command === r.command) : html`<div>${content}</div>`;
  };
  const groups = v.sections.map(g => html`<section><h2>${g.title}</h2><div class="cx-rows">${g.rows.map(row)}</div></section>`);
  const directory = views.get("packs")!.sections[0].rows;
  const packs = [...views.values()].filter(x => x.pack && x.command === "packs " + x.pack);
  const layout = () => {
    switch (v.layout) {
      case "overview": return html`<div class="cx-split"><div>${groups.slice(0, 2)}</div><div>${groups.slice(2)}</div></div>`;
      case "board": return html`<div class="cx-board">${groups}</div>`;
      case "directory": {
        const selected = v.pack ? v : views.get(directory[0].command!)!;
        return html`<div class="cx-directory" data-selected="${String(!!v.pack)}">
          <div class="cx-rows">${directory.map(row)}</div>
          <article>${link("packs", "← All packs")}<h2>${selected.title}</h2><p>${selected.summary}</p>
          ${link("packs " + selected.pack, "Open " + selected.title + " →")}
          <h3>Current work</h3><div class="cx-rows">${selected.sections[0].rows.map(row)}</div></article></div>`;
      }
      default: return html`<div class="cx-list">${groups}</div>`;
    }
  };
  const body = html`<div class="cx" data-terminal="${String(terminal)}">
    <header><strong>${icon("brand")} Dovre</strong><small>Canary · Demo data</small>
    <button type="button" id="cx-find" aria-label="Search commands" aria-keyshortcuts="Control+k Meta+k">${icon("search")}<span>Jump to…</span><kbd>⌘ / Ctrl K</kbd></button>
    <button type="button" id="cx-shortcuts" aria-label="Keyboard shortcuts">?</button>
    <nav aria-label="Mode">${link(v.command, "Workspace", !terminal, false)}${link(v.command, "Terminal", terminal, true)}</nav></header>
    ${dialogs}
    ${terminal ? html`<main class="cx-term"><p>❯ dovre ${v.command}</p>
      ${invalid ? html`<p role="alert">Unknown command. Try dovre help.</p>` : ""}
      <pre>${plain(v)}</pre>
      <form action="/" method="get" data-command="${invalid ? "" : v.command}"><input type="hidden" name="mode" value="terminal">
      <label for="cx-command">❯</label><input id="cx-command" name="q" aria-label="Dovre command" placeholder="dovre help" autofocus spellcheck="false" maxlength="256" list="cx-commands" autocomplete="off" required>
      <datalist id="cx-commands">${[...views.keys()].map(cmd => html`<option value="dovre ${cmd}"></option>`)}</datalist>
      <button>Run ↵</button></form>
      <nav aria-label="Commands">${["now","today","packs","help", ...new Set(v.sections.flatMap(g => g.rows.flatMap(r => r.command ? [r.command] : [])).slice(0, 4))].map(cmd => link(cmd, cmd))}</nav>
    </main>` : html`<div class="cx-frame">
      <aside><nav aria-label="Workspace">
        ${link("now", html`${icon("health")} Now`, v.command === "now")}
        ${link("today", html`${icon("home")} Today`, v.command === "today")}
        ${link("packs", html`${icon("layers")} Packs`, v.layout === "directory")}
        <small>Workspace</small>
        ${packs.map((p, i) => link(p.command, html`${icon(directory[i].icon!)}${p.title}`, v.pack === p.pack && v.layout !== "directory"))}
      </nav></aside>
      <main><div class="cx-hero"><small>${v.pack ? html`${link("packs", "Packs")} / ${link(v.layout === "detail" ? "packs " + v.pack : "packs info " + v.pack, views.get("packs " + v.pack)?.title)}` : "Northwind"}</small>
        <h1>${v.layout === "directory" ? "Packs" : v.title}</h1>
        <p>${v.layout === "directory" ? directory.length + " packs in your workspace" : v.summary}</p>
        ${v.layout === "overview" ? ridge : ""}
      </div>${layout()}</main></div>`}
  </div>`;
  return shell({ canary: true, frame: { nav: [], operator: "demo" }, title: v.title + " · Dovre canary", body,
    head: html`<script type="module" src="/canary.js"></script>` });
}
