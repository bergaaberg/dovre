import { html, shell } from "../html.ts";
import { safeUrl } from "../pages/parts.ts";
import { ConfirmSubmit, icon, type Child } from "../ui/kit.ts";
import { inspection, type Row, type View } from "./model.ts";
import { completionSeed } from "./operations.ts";
import type { Workspace } from "./pack.ts";
import { renderActions, type ActionFeedback } from "./render-actions.ts";
import { sizeText } from "./pack-files.ts";
import { renderBlocks } from "./render-blocks.ts";
import { renderTerminalBlocks } from "./render-terminal.ts";
import type { CommandEngine } from "./resolve.ts";
import { createSurfaceRegistry, type SurfaceRegistry } from "./surface-registry.ts";

const ridge = html`<svg class="cx-ridge" aria-hidden="true" viewBox="0 0 360 130" preserveAspectRatio="xMaxYMid meet">
<circle cx="258" cy="39" r="21" fill="#d99554" opacity=".52"/>
<g fill="currentColor">
<path opacity=".12" d="M0 114L47 90L79 92L126 48L140 56L174 28L209 56L228 49L269 83L323 53L360 73V114Z"/>
<path opacity=".24" d="M33 114L93 92L132 79L153 82L203 54L219 61L241 56L295 86L336 73L360 76V114Z"/>
<path opacity=".46" d="M86 114L175 95L223 98L303 67L324 76L360 52V114Z"/>
<path opacity=".85" d="M167 114L266 104L321 86L360 91V114Z"/>
</g></svg>`;

export type Skin = "editorial" | "workbench";
export const SKINS: readonly Skin[] = ["editorial", "workbench"];
export type CheckoutSwitcher = { active: string; options: readonly { repo: string; label: string }[] };

export function normalizeSkin(raw?: string): Skin {
  return raw === "workbench" ? "workbench" : "editorial";
}

export function renderWorkspacePage(
  views: Workspace,
  v: View,
  terminal: boolean,
  invalid = false,
  from?: string,
  feedback?: string,
  errorMessage?: string,
  skin: Skin = "editorial",
  live = false,
  actFeedback?: ActionFeedback,
  checkout?: CheckoutSwitcher,
  engine?: CommandEngine,
  extraSurfaces?: SurfaceRegistry,
  /** Whether a phone can keep this as an app, which an iPhone wants before it shows notifications. */
  installable = false,
  /** Whether the chosen skin is kept for whoever looks. Then no link carries it: an old tab's would choose it again. */
  skinKept = false,
) {
  const carried: Skin = skinKept ? "editorial" : skin;
  const { jumps, label } = views;
  const surfaces = views.surfaceRenderers?.size || extraSurfaces
    ? (() => {
        const reg = createSurfaceRegistry(views.surfaceRenderers);
        if (extraSurfaces) {
          for (const m of extraSurfaces.mounts()) {
            if (!reg.has(m)) reg.register(m, (b, e) => extraSurfaces.render(b, e));
          }
        }
        return reg;
      })()
    : undefined;
  const inspect = inspection(views, v, from);
  const href = (q: string, cli = terminal, source?: string, hash = "") => {
    const params = new URLSearchParams({ q, mode: cli ? "terminal" : "workspace" });
    if (carried !== "editorial") params.set("skin", carried);
    if (source) params.set("from", source);
    return safeUrl("/?" + params + hash);
  };
  const link = (command: string, label: Child, active = false, cli = terminal) =>
    html`<a href="${href(command, cli, command === v.command ? inspect?.source.command : undefined)}"${active ? html` aria-current="page"` : ""}>${label}</a>`;
  const destinations = [...new Set([...jumps.keys(), ...views.keys()])].map(cmd => views.get(cmd)!);
  const directory = views.get("packs")!.sections[0].rows;
  const packs = [...views.values()].filter(x => x.pack && x.command === "packs " + x.pack);
  const current = inspect?.source ?? v;
  const tab = current.command === "today" ? "today" : current.pack || current.layout === "directory" ? "packs" : "now";
  const mobile = html`<nav class="cx-tabs" aria-label="Mobile navigation">
    ${link("now", html`${icon("health")} Now`, !terminal && tab === "now", false)}
    ${link("today", html`${icon("home")} Today`, !terminal && tab === "today", false)}
    <button type="button" id="cx-switch" aria-haspopup="dialog" aria-controls="cx-jump">${icon("compass")} Jump</button>
    ${link("packs", html`${icon("layers")} Packs`, !terminal && tab === "packs", false)}
    <a data-mode href="${href(v.command, !terminal, inspect?.source.command)}">${terminal ? html`${icon("box")} Workspace` : html`${icon("agents")} Terminal`}</a>
  </nav>`;
  const jumpKeys = [...jumps].map(([cmd, key]) => html`<span><kbd>${key}</kbd> ${views.get(cmd)?.title}</span>`);
  const activeCheckoutLabel = checkout?.options.find((o) => o.repo === checkout.active)?.label ?? checkout?.active ?? "";
  const repoMenu = (extraClass = "") => checkout && checkout.options.length > 1
    ? html`<details class="cx-repo-menu${extraClass ? ` ${extraClass}` : ""}">
        <summary aria-label="Active repository">${icon("branch")}<span>${activeCheckoutLabel}</span><small>Switch ▾</small></summary>
        <form method="post" action="/checkout" class="cx-repo-list">
          <input type="hidden" name="q" value="${v.command}">
          <input type="hidden" name="mode" value="${terminal ? "terminal" : "workspace"}">
          ${carried !== "editorial" ? html`<input type="hidden" name="skin" value="${carried}">` : ""}
          ${checkout.options.map((opt) =>
            html`<button type="submit" name="repo" value="${opt.repo}"${opt.repo === checkout.active ? html` aria-current="true"` : ""}>${opt.label}</button>`,
          )}
        </form>
      </details>`
    : "";
  const dialogs = html`
    <dialog id="cx-jump" aria-label="Go to a page or command"><div>
      <h2 class="cx-switch-title">Jump to</h2>
      <div class="cx-tools">${icon("search")}<input type="search" aria-label="Find a page or command" role="combobox"
        aria-controls="cx-results" aria-expanded="true" placeholder="Find a page or command…" autocomplete="off" autofocus>
        <button type="button" aria-label="Close search"><span>Esc</span><span>✕</span></button></div>
      ${repoMenu("cx-jump-repos")}
      <div class="cx-pack-links" hidden>
        ${packs.map((p, i) => link(p.command, html`${icon(directory[i].icon!)}<span>${p.title}<small>${p.summary}</small></span>`, false, false))}
      </div>
      <div id="cx-results" role="listbox" aria-label="Destinations">
        ${destinations.map(({ title, command }, i) => html`<a role="option" tabindex="-1" id="cx-opt-${i}" data-command="${command}"
          data-jump="${jumps.get(command) ?? ""}" href="${href(command)}"><span>${title}<small>dovre ${command}</small></span>
          ${jumps.has(command) ? html`<kbd>g ${jumps.get(command)}</kbd>` : ""}</a>`)}
      </div>
      <p role="status" hidden>No matches. Try a pack name or record ID.</p>
    </div></dialog>
    <dialog id="cx-keys" aria-labelledby="cx-key-title"><div>
      <div class="cx-tools"><h2 id="cx-key-title">Keyboard shortcuts</h2><button type="button" aria-label="Close shortcuts">Esc</button></div>
      <p><kbd>⌘ K</kbd> or <kbd>Ctrl K</kbd> Find a page or command</p>
      <p><kbd>Ctrl .</kbd> Switch workspace and terminal</p>
      <p><kbd>↑</kbd> <kbd>↓</kbd> Search results or command history</p>
      <p><kbd>Tab</kbd> Complete or show matches · <kbd>↑</kbd> <kbd>↓</kbd> Choose</p>
      <p><kbd>1</kbd> … <kbd>Enter</kbd> Open a numbered result</p>
      <p><kbd>Ctrl L</kbd> Clear output · <kbd>Ctrl U</kbd> Clear input</p>
      <p><kbd>Esc</kbd> Close a dialog or leave the prompt</p>
      <p><kbd>[</kbd> <kbd>]</kbd> or <kbd>K</kbd> <kbd>J</kbd> Previous or next record · <kbd>Esc</kbd> Back to list</p>
      <label><input type="checkbox" checked> Enable single-key shortcuts outside text fields</label>
      <p><kbd>j</kbd> <kbd>k</kbd> Next or previous link · <kbd>Enter</kbd> Open</p>
      <p><kbd>/</kbd> Search or focus prompt · <kbd>?</kbd> Shortcuts</p>
      <p>Press <kbd>g</kbd> then a letter</p><div class="cx-jumps">${jumpKeys}</div>
    </div></dialog>
    <div id="cx-prefix" class="cx-jumps" role="status" hidden><b>Go to</b>${jumpKeys}</div>`;
  const anchor = (cmd: string) => "record-" + cmd.replaceAll(" ", "-");
  const row = (r: Row, source: string) => {
    const content = html`${r.icon ? icon(r.icon) : ""}<span>${r.title}<small>${r.note}</small></span>`;
    if (r.command && views.get(r.command)?.layout === "detail") {
      return html`<a id="${anchor(r.command)}" href="${href(r.command, false, source)}"${v.command === r.command ? html` aria-current="page"` : ""}>${content}</a>`;
    }
    return r.command ? link(r.command, content, v.command === r.command) : html`<div>${content}</div>`;
  };
  const groups = (inspect?.sections ?? v.sections).map(g => html`<section><h2>${g.title}</h2><div class="cx-rows">${g.rows.map(r => row(r, inspect?.source.command ?? v.command))}</div></section>`);
  const controls = () => {
    if (!inspect) return "";
    const { source, index, commands } = inspect;
    const step = (delta: number, label: string) => {
      const cmd = commands[index + delta];
      return cmd ? html`<a data-step="${delta}" href="${href(cmd, terminal, source.command)}">${label}</a>` : html`<span aria-disabled="true">${label}</span>`;
    };
    return html`<nav class="cx-step" aria-label="Record navigation">
      <a data-return href="${href(source.command, terminal, undefined, terminal ? "" : "#" + anchor(v.command))}">← ${source.title}</a>
      ${step(-1, "Previous")}<small>${index + 1} / ${commands.length}</small>${step(1, "Next")}
    </nav>`;
  };
  const drop = () => (v.files ? html`<div class="cx-drop" data-drop="${v.pack}" data-max="${String(v.files.maxBytes)}" data-max-text="${sizeText(v.files.maxBytes)}">
      <label><input type="file" multiple accept="${v.files.accept.join(",")}">${v.files.label}, or <u>choose one</u></label><p role="status"></p>
    </div>` : "");
  const app = () => (!v.app ? "" : !v.app.script ? html`<p class="cx-app-note">${v.app.note}</p>` : html`<div class="cx-app" data-app="${v.pack}" data-script="${v.app.script}"${v.app.covers ? html` data-covers` : ""}>
      ${v.app.styles ? html`<link rel="stylesheet" href="${v.app.styles}">` : ""}<div data-app-root></div>
    </div>`);
  /** On a long record the actions, and what the last one did, would be out of sight at the end. */
  const long = (v.blocks?.length ?? 0) > 4;
  const covers = !inspect && v.app?.script ? v.app.covers : undefined;
  const actions = (list = v.actions ?? [], said: typeof actFeedback | null = actFeedback) => {
    if (!v.rex && (list.length || said)) {
      return renderActions(list, {
        command: v.command,
        terminal,
        feedback: said ?? undefined,
        skin: carried,
        from: inspect?.source.command,
        menu: long,
      });
    }
    if (!v.rex) return "";
    const { kind, repo, version, agents } = v.rex;
    const resume = kind === "resume";
    const label = resume ? "Resume in Rex" : kind === "review" ? "Review in Rex" : kind === "issue" ? "Work in Rex" : "Start in Rex";
    const question = resume ? "Switch to this live pane on your Mac?"
      : "Open an interactive agent in the local checkout of " + repo + "? It runs with your normal permissions, outside the sandbox.";
    return html`<div class="cx-rex">
      ${feedback === "opened" ? html`<p role="status">Pane ready. Switch to your Rex session if it didn’t come forward. Reload for updated activity.</p>`
        : feedback === "unavailable" ? html`<p role="alert">Could not open Rex. Check the session, checkout and latest GitHub revision before retrying.</p>` : ""}
      <form method="post" action="/rex">
        <input type="hidden" name="command" value="${kind === "session" ? "packs agents" : v.command}">
        <input type="hidden" name="version" value="${version}">
        <input type="hidden" name="mode" value="${terminal ? "terminal" : "workspace"}">
        ${resume ? "" : html`<label>Agent <select name="agent">
          ${agents.map(a => html`<option value="${a}">${a === "codex" ? "Codex" : a === "claude" ? "Claude" : "agy"}</option>`)}
        </select></label>`}
        ${ConfirmSubmit({ label, question, kind: "agents.rex", primary: true, more: "" })}
      </form></div>`;
  };
  /** A short record without a list beside it is read first and acted on after, like one with. */
  const after = !inspect && v.layout === "detail" && !long;
  const layout = () => {
    if (inspect) return html`<div class="cx-inspect">
      <div class="${inspect.source.layout === "board" ? "cx-board" : inspect.source.layout === "timeline" ? "cx-timeline" : "cx-list"}">${groups}</div>
      <article id="cx-record" tabindex="0" aria-labelledby="cx-title">
        <small>${views.get("packs " + v.pack)?.title}${v.sections[0] ? html` · ${v.sections[0].title}` : ""}</small>
        <h1 id="cx-title">${v.title}</h1><p>${v.summary}</p>
        ${long ? actions() : ""}
        ${v.blocks?.length
          ? renderBlocks(v.blocks, href, inspect.source.command, engine, surfaces)
          : v.sections.map(section => section.rows.filter(r => !r.command).map(r => html`<p>${r.title}</p><small>${r.note}</small>`))}
        ${inspect.source.command === "packs " + v.pack ? "" : link("packs " + v.pack, "Open " + views.get("packs " + v.pack)?.title + " →")}
        ${long ? "" : actions()}
        <a class="cx-open-term" href="${href(v.command, true, inspect.source.command)}">${icon("agents")} Open in Terminal</a>
      </article>
    </div>`;
    switch (v.layout) {
      case "overview": return v.blocks?.length
        ? renderBlocks(v.blocks, href, v.command, engine, surfaces)
        : html`<div class="cx-split"><div>${groups.slice(0, 2)}</div><div>${groups.slice(2)}</div></div>`;
      case "timeline": return v.blocks?.length
        ? renderBlocks(v.blocks, href, v.command, engine, surfaces)
        : html`<div class="cx-timeline">${groups}</div>`;
      case "board": return v.blocks?.length
        ? renderBlocks(v.blocks, href, v.command, engine, surfaces)
        : html`<div class="cx-board">${groups}</div>`;
      case "directory": {
        const selected = v.pack ? v : views.get(directory[0].command!)!;
        return html`<div class="cx-directory" data-selected="${String(!!v.pack)}">
          <div class="cx-rows">${directory.map(r => row(r, v.command))}</div>
          <article>${link("packs", "← All packs")}<h2>${selected.title}</h2><p>${selected.summary}</p>
          ${link("packs " + selected.pack, "Open " + selected.title + " →")}
          <h3>Current work</h3><div class="cx-rows">${selected.sections[0].rows.map(r => row(r, selected.command))}</div></article></div>`;
      }
      default: return v.blocks?.length
        ? renderBlocks(v.blocks, href, v.command, engine, surfaces)
        : html`<div class="cx-list">${groups}</div>`;
    }
  };
  const terminalRows = () => {
    let number = 0;
    return v.sections.map(group => html`<section><h2>${group.title}</h2>${group.rows.map(r => {
      const label = html`<span>${r.title}${r.note ? html`<small>${r.note}</small>` : ""}</span>`;
      if (!r.command) return html`<div class="cx-line">${label}</div>`;
      const source = views.get(r.command)?.layout === "detail" ? v.command : undefined;
      return html`<a class="cx-line" data-number="${++number}" href="${href(r.command, true, source)}"><b>${number}</b>${label}</a>`;
    })}</section>`);
  };
  const altSkin: Skin = skin === "workbench" ? "editorial" : "workbench";
  const skinParams = new URLSearchParams({ q: v.command, mode: terminal ? "terminal" : "workspace" });
  // Always named: left out, a kept skin would win and there'd be no way back.
  skinParams.set("skin", altSkin);
  if (inspect?.source.command) skinParams.set("from", inspect.source.command);
  const skinHref = safeUrl("/?" + skinParams);
  const body = html`<div class="cx" data-terminal="${String(terminal)}" data-skin="${skin}" data-live="${String(live)}">
    <div id="cx-live-status" class="cx-live-banner" role="status" aria-live="polite"></div>
    <header><strong>${icon("brand")} Dovre</strong><small>Canary · ${label}</small>
    <button type="button" id="cx-find" aria-label="Search commands" aria-keyshortcuts="Control+k Meta+k">${icon("search")}<span>Jump to…</span><kbd>⌘ / Ctrl K</kbd></button>
    <a class="cx-skin-toggle"${skinKept ? html` data-kept` : ""} href="${skinHref}" aria-label="Switch theme">${altSkin === "workbench" ? "Workbench" : "Editorial"}</a>
    <button type="button" id="cx-shortcuts" aria-label="Keyboard shortcuts">?</button>
    <nav aria-label="Mode">${link(v.command, "Workspace", !terminal, false)}${link(v.command, "Terminal", terminal, true)}</nav></header>
    ${dialogs}
    ${inspect && !terminal ? html`<dialog id="cx-sheet" aria-labelledby="cx-title"><div>
      <div class="cx-tools"><h2>${inspect.source.title}</h2><button type="button" aria-label="Close record">✕</button></div>
    </div></dialog>` : ""}
    ${terminal ? html`<main class="cx-term">
      <div id="cx-log" role="log" aria-label="Command output" tabindex="0">
        ${invalid ? html`<p role="alert">${errorMessage ?? "Unknown command. Try dovre help."}</p>` : ""}
        <article class="cx-output" data-command="${v.command}">
          <div class="cx-echo"><span>❯</span> dovre ${v.command}</div>
          ${controls()}
          <h1>${v.title}</h1><p>${v.summary}</p>
          ${actions()}
          ${v.blocks?.length ? renderTerminalBlocks(v.blocks, href, v.command) : terminalRows()}
          ${v.app ? html`<p>${v.app.note}</p>` : ""}
        </article>
      </div>
      <div class="cx-prompt">
        <div id="cx-complete" role="listbox" aria-label="Completions" data-completions="${JSON.stringify(completionSeed(views.operations))}" hidden></div>
        <p id="cx-message" role="status"></p>
        <form action="/" method="get" data-command="${invalid ? "" : v.command}"><input type="hidden" name="mode" value="terminal">
          <label for="cx-command">❯</label><input id="cx-command" name="q" aria-label="Dovre command" placeholder="Type a command or result number" autofocus spellcheck="false" autocapitalize="off" maxlength="256" list="cx-commands" autocomplete="off" required>
          <datalist id="cx-commands">${[...views.keys()].map(cmd => html`<option value="dovre ${cmd}"></option>`)}</datalist>
          <button>Run ↵</button>
        </form>
        <nav aria-label="Commands">${["now","today","packs","help"].map(cmd => link(cmd, cmd))}
          <small>Tab complete · ↑ history · Ctrl L clear</small>
        </nav>
      </div>
    </main>` : html`<div class="cx-frame">
      <aside><nav aria-label="Workspace">
        ${link("now", html`${icon("health")} Now`, v.command === "now")}
        ${link("today", html`${icon("home")} Today`, v.command === "today")}
        ${link("packs", html`${icon("layers")} Packs`, v.layout === "directory")}
        ${views.has("status")
          ? (() => {
              const sv = views.get("status")!;
              const tone = /error/i.test(sv.summary) ? "bad" : /stale/i.test(sv.summary) ? "warn" : "ok";
              return link("status", html`${icon("shield")}<span>Status</span><span class="cx-status-pill" data-tone="${tone}">${tone === "ok" ? "OK" : tone === "warn" ? "Stale" : "Err"}</span>`, v.command === "status");
            })()
          : ""}
        ${repoMenu()}
        <small>Workspace</small>
        ${packs.map((p, i) => {
          const entryCount = p.sections.reduce((n, s) => n + s.rows.filter((r) => r.command && views.get(r.command)?.layout === "detail").length, 0);
          const badge = p.badge ?? (entryCount > 0 ? { text: String(entryCount), tone: "neutral" as const } : undefined);
          return link(
            p.command,
            html`${icon(directory[i].icon!)}<span>${p.title}</span>${badge ? html`<span class="cx-nav-count" data-tone="${badge.tone ?? "neutral"}">${badge.text}</span>` : ""}`,
            v.pack === p.pack && v.layout !== "directory",
          );
        })}
      </nav></aside>
      <main${v.refreshEvery ? html` data-every="${String(Math.max(10, v.refreshEvery))}"` : ""}>${inspect ? controls() : html`<div class="cx-hero" data-view="${v.command}"><small>${v.pack ? html`${link("packs", "Packs")} / ${link("packs info " + v.pack, views.get("packs " + v.pack)?.title)}` : label}</small>
        <h1>${v.layout === "directory" ? "Packs" : v.title}</h1>
        <p>${v.layout === "directory" ? directory.length + (directory.length === 1 ? " pack" : " packs") + " in your workspace" : v.summary}</p>
        ${v.layout === "overview" ? ridge : ""}
      </div>`}${covers
        ? html`${actions([])}${app()}<div class="cx-app-blocks">${layout()}${covers === "page" ? actions(undefined, null) : ""}</div>${drop()}${covers === "page" ? "" : actions(undefined, null)}`
        : html`${inspect ? "" : drop()}${inspect || after ? "" : actions()}${layout()}${app()}${after ? actions() : ""}`}</main></div>`}
    ${mobile}
  </div>`;
  return shell({ canary: true, frame: { nav: [], operator: label }, title: v.title + " · Dovre canary", body,
    head: html`${installable ? html`<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials"><link rel="apple-touch-icon" href="/assets/icon-192.png">` : ""}<script type="module" src="/canary.js"></script>` });
}

/** @deprecated Use `renderWorkspacePage`. */
export const canaryPage = renderWorkspacePage;
