/**
 * The Tasks page, run by Dovre as `app` (`contract.ts`). What a task says goes in as text, never as HTML.
 * `app.ts` answers `list`, `change` and `start`; every change comes back with the steps that undo it.
 */
const PRIO = ["urgent", "high", "normal", "low"], KINDS = { task: "Task", bug: "Bug", pm: "Initiative", dec: "Decision", adr: "ADR", aud: "Audit" };
const AGENTS = { claude: "Claude", codex: "Codex", agy: "Antigravity" };
const GROUPS = [["needs", "Needs you"], ["inbox", "Inbox"], ["doing", "Doing"], ["next", "Next"], ["waiting", "Waiting"], ["later", "Later"], ["done", "Done today"]];
const NAME = { ...Object.fromEntries(GROUPS), done: "Done" };
const ICON = { tick: "M5 12.5l4.5 4.5L19 7.5", x: "M6 6l12 12M18 6L6 18", go: "M9 5l7 7-7 7" };
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"], LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** What's kept when the person goes to another page of Dovre's and comes back: the browser runs this file once. */
const kept = { line: "", off: new Set(), past: [], steps: new Set(), shown: new Set(), drafts: new Map(), agent: "" };
const look = (() => { try { return JSON.parse(localStorage.getItem("dovre-tasks")) ?? {}; } catch { return {}; } })();
const saveLook = () => { try { localStorage.setItem("dovre-tasks", JSON.stringify(look)); } catch { /* It's only how the page looks. */ } };

function put(node, attrs, kids) {
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false || v === null) continue;
    if (k.startsWith("on")) node[k] = v;
    else if (k === "value") node.value = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...kids.flat().filter((k) => k !== undefined && k !== false && k !== null));
  return node;
}
const el = (tag, attrs = {}, ...kids) => {
  const node = put(document.createElement(tag), Object.fromEntries(Object.entries(attrs).filter(([k]) => k !== "value")), kids);
  // After its options, which a select's value is one of.
  if (attrs.value !== undefined) node.value = attrs.value;
  return node;
};
const svg = (tag, attrs = {}, ...kids) => put(document.createElementNS("http://www.w3.org/2000/svg", tag), attrs, kids);
const icon = (name, more = "") => svg("svg", { class: `icon ${more}`, viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("path", { d: ICON[name] }));
const bars = (p) => el("span", { class: `pri ${p}`, title: `${cap(p)} priority` }, p === "urgent"
  ? svg("svg", { viewBox: "0 0 16 16" }, svg("path", { "fill-rule": "evenodd", d: "M4 1h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3V4a3 3 0 0 1 3-3zm3 3v5h2V4zm0 6.4v1.8h2v-1.8z" }))
  : svg("svg", { viewBox: "0 0 16 16" }, [[1, 10, 5], [6.2, 6, 9], [11.4, 2, 13]].map(([x, y, h], i) => svg("rect", { x, y, width: 3.4, height: h, rx: 1, ...(i < 4 - PRIO.indexOf(p) ? {} : { class: "o" }) }))));

const inline = (text) => text.split(/(\*\*[^*]+\*\*|`[^`]+`|https?:\/\/[^\s)<>]+)/).map((p) =>
  p.startsWith("**") && p.length > 4 ? el("strong", {}, p.slice(2, -2))
  : p.startsWith("`") && p.length > 2 ? el("code", {}, p.slice(1, -1))
  : /^https?:\/\//.test(p) ? el("a", { href: p, target: "_blank", rel: "noreferrer" }, p.replace(/^https?:\/\//, ""))
  : p);
const ITEM = /^\s*[-*]\s+/;
/** Paragraphs, lists, headings, **bold**, `code` and links. Anything else stays as it was written. */
function markdown(text) {
  const out = [];
  for (const part of text.split(/\n{2,}/)) {
    let list, para;
    for (const line of part.split("\n")) {
      if (ITEM.test(line)) {
        para = undefined;
        if (!list) out.push(list = el("ul"));
        list.append(el("li", {}, inline(line.replace(ITEM, ""))));
      } else if (/^#{1,4}\s+/.test(line)) {
        list = para = undefined;
        out.push(el("p", {}, el("strong", {}, line.replace(/^#+\s+/, ""))));
      } else {
        list = undefined;
        if (para) para.append(el("br"), ...inline(line));
        else out.push(para = el("p", {}, inline(line)));
      }
    }
  }
  return out;
}
const plain = (text) => text.slice(0, 400).replace(/^\s*(?:[-*]|#+)\s+/gm, "").replace(/[*`]/g, "").replace(/\s+/g, " ").trim();
const LINE = /^\s*(?:(?:[-*]|\d+[.)])\s+)?(?:\[([ xX]?)\]\s*)?(.*)$/;
const listed = (text) => text.split("\n").map((l) => LINE.exec(l)[2].trim()).filter(Boolean);

export default async function mount({ root, call, signal, onChange, motion }) {
  let S = await call("list");
  let json = JSON.stringify(S), open = null, at = null, only = null, q = "", editing = false, drag = null, waiting = false, stale = "";
  const sel = new Set(), refs = {}, still = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.hidden;
  const small = matchMedia("(max-width: 1100px)");
  if (/^(?:dovre )?packs tasks board$/.test(new URLSearchParams(location.search).get("q") ?? "")) look.view = "board";
  look.view = look.view === "board" ? "board" : "list";
  look.sort = ["own", "prio", "due"].includes(look.sort) ? look.sort : "own";
  const on = (target, name, fn, more) => target.addEventListener(name, fn, { signal, ...more });

  // Days, all counted from the server's today: it knows which time zone the tasks live in.
  const noon = (s) => Date.parse(`${s}T12:00:00Z`);
  const day = (n = 0) => new Date(noon(S.today) + n * 864e5).toISOString().slice(0, 10);
  const far = (s) => Math.round((noon(s) - noon(S.today)) / 864e5);
  const weekday = (s) => new Date(noon(s)).getUTCDay();
  const nextDay = (w) => day((DAYS.indexOf(w) - weekday(S.today) + 7) % 7 || 7);
  const short = (s) => `${+s.slice(8)} ${cap(MONTHS[+s.slice(5, 7) - 1])}${s.slice(0, 4) === S.today.slice(0, 4) || Math.abs(far(s)) < 200 ? "" : ` ${s.slice(0, 4)}`}`;
  const says = (s) => { const n = far(s); return n < -1 ? `${-n} days late` : n === -1 ? "1 day late" : n === 0 ? "Today" : n === 1 ? "Tomorrow" : n < 7 ? LONG[weekday(s)] : short(s); };
  const inWords = (s) => { const w = says(s); return /^(Today|Tomorrow)$/.test(w) ? w.toLowerCase() : w; };
  function dayFrom(word) {
    const w = word.toLowerCase();
    if (w === "today") return day();
    if (w === "tomorrow") return day(1);
    if (w === "next week") return nextDay("mon");
    const m = /^(\d{1,2})[ .]*([a-z]{3})/.exec(w);
    if (!m) return nextDay(w.slice(0, 3));
    const of = (year) => `${year}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    const exists = (s) => { const d = new Date(noon(s)); return !Number.isNaN(+d) && d.toISOString().startsWith(s); };
    const year = +S.today.slice(0, 4);
    return [of(year), of(year + 1)].find((s) => exists(s) && far(s) >= 0);
  }
  const ago = (ms) => { const m = Math.max(0, Math.round((S.now - ms) / 6e4)); return m < 1 ? "just now" : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`; };
  const moment = (ms) => { const w = ago(ms); return w === "just now" ? w : `${w} ago`; };

  // Repos go by their short names, unless two have the same.
  const shortOf = (r) => r.split("/").pop();
  const repoName = (r) => (S.repos.filter((o) => shortOf(o) === shortOf(r)).length > 1 ? r : shortOf(r));

  function parse(text) {
    const [first, ...rest] = text.split("\n"), out = {};
    let s = first;
    const take = (key, re, fn) => {
      if (kept.off.has(key)) return;
      const m = re.exec(s), v = m ? fn(m) : undefined;
      if (v === undefined) return;
      out[key] = v;
      s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`.replace(/\s+/g, " ").trim();
    };
    take("kind", /^\s*(bug|init|pm|dec|adr|audit|aud):\s*/i, (m) => ({ init: "pm", audit: "aud" })[m[1].toLowerCase()] ?? m[1].toLowerCase());
    take("repo", /(?:^|\s)#([\w./-]{2,})/, (m) => { const w = m[1].toLowerCase(); return S.repos.find((r) => shortOf(r) === w || r === w) ?? S.repos.find((r) => shortOf(r).startsWith(w) || r.startsWith(w)); });
    take("private", /(?:^|\s)!private(?=\s|$)/i, () => true);
    take("priority", /(?:^|\s)!(urgent|high|low|!)?(?=\s|$)/i, (m) => ({ urgent: "urgent", "!": "urgent", low: "low" })[(m[1] ?? "").toLowerCase()] ?? "high");
    take("waitingOn", /[,\s]+waiting for (\p{L}[\p{L}\p{N}-]*)/iu, (m) => m[1]);
    take("later", /\s+later$/i, () => true);
    take("due", /\s+(?:(?:due|by|on)\s+)?(today|tomorrow|next week|(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|\d{1,2}[ .]*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)$/i, (m) => dayFrom(m[1]));
    const li = (l) => ITEM.test(l) && listed(l)[0];
    return { ...out, title: s || first.trim(), subtasks: rest.map(li).filter(Boolean), notes: rest.filter((l) => !li(l)).join("\n").trim() };
  }

  const byId = (id) => S.tasks.find((t) => t.id === id), isDone = (t) => t.status === "done";
  const pressing = (t) => t.due && far(t.due) <= 0;
  const holds = (t) => t.after.map(byId).filter((b) => b && !isDone(b));
  /** The group it's shown in. Needs you is worked out, never set. */
  const where = (t) => isDone(t) ? "done"
    : t.run?.is === "on" ? "doing"
    : (t.run?.is === "back" && t.status === "doing") || pressing(t) ? "needs"
    : t.status !== "later" && holds(t).length ? "waiting"
    : t.status;
  const fits = (t) => {
    if (only && (only === "late" ? !(t.due && far(t.due) < 0) : t.due !== only)) return false;
    if (!q.trim()) return true;
    const text = [t.title, t.notes, t.repo && `#${repoName(t.repo)}`, `!${t.priority}`, KINDS[t.kind], t.label, t.waitingOn, ...t.subtasks.map((s) => s.title)].join(" ").toLowerCase();
    return q.toLowerCase().split(/\s+/).every((w) => text.includes(w));
  };
  const inGroup = (g) => {
    const list = S.tasks.filter((t) => where(t) === g && fits(t));
    return look.sort === "own" ? list : list.sort((a, b) => look.sort === "prio" ? PRIO.indexOf(a.priority) - PRIO.indexOf(b.priority) : (a.due ?? "9").localeCompare(b.due ?? "9"));
  };
  const folds = (g) => (g === "later" || g === "done") && look.view === "list" && !q.trim() && !only;
  const seen = () => GROUPS.flatMap(([g]) => (folds(g) && !kept.shown.has(g) ? [] : inGroup(g)));
  const quoted = (t) => `“${t.title.length > 34 ? `${t.title.slice(0, 32).trim()}…` : t.title}”`;
  const many = (ids) => (ids.length > 1 ? `${ids.length} tasks` : quoted(byId(ids[0])));

  // What was said last, and the bar for several, lie over everything, also over the pane on a phone.
  let toastTimer;
  const over = (node, show) => {
    if (node.matches(":popover-open")) node.hidePopover();
    if (show) node.showPopover();
  };
  const toast = (text, undo) => {
    clearTimeout(toastTimer);
    refs.toast.replaceChildren(el("span", {}, text), undo ? el("button", { onclick: undoIt }, "Undo") : "");
    over(refs.toast, true);
    toastTimer = setTimeout(() => over(refs.toast, false), 7000);
  };

  // Writes go one after another, so each is made from what the one before it left.
  let line = Promise.resolve();
  const inTurn = (work) => { const mine = line.then(work, work); line = mine.catch(() => {}); return mine; };
  let news = 0;
  function take(state) {
    news++;
    const next = JSON.stringify({ ...state, now: 0 }), same = next === json;
    S = state;
    json = next;
    stale = "";
    if (only && only !== "late" && far(only) < 0) only = null;
    if (open && !byId(open)) shutPane();
    for (const id of sel) if (!byId(id)) sel.delete(id);
    return !same;
  }
  const unread = (err) => { if (!signal.aborted) { console.error(err); stale = "Dovre doesn't answer, so this may be old."; draw(); } };
  async function read() {
    const was = news;
    try {
      const state = await call("list");
      // A write has answered in the meantime, and knows better.
      if (was === news && (take(state) || refs.stale.textContent)) redraw();
    } catch (err) { unread(err); }
  }
  /** Asks for a change. `text` says what was done, `key` joins what's typed in one go into one undo. */
  const ask = (name, input, { text, key, quiet } = {}) => inTurn(async () => {
    let answer;
    try {
      // The first value is the answer; the rest of Dovre has read the tasks again when the call ends.
      answer = await new Promise((yes, no) => call(name, input, { onValue: yes }).then(yes, no));
    } catch (err) {
      if (signal.aborted) return undefined;
      console.error(err);
      toast("Dovre didn't answer, so it may not have been saved.");
      await read();
      return undefined;
    }
    take(answer.state);
    if (answer.undo.length) {
      const last = kept.past.at(-1);
      if (key && last?.key === key) last.steps = [{ ...last.steps[0], was: answer.undo[0].was }];
      else kept.past.push({ steps: answer.undo, key });
      if (kept.past.length > 40) kept.past.shift();
    }
    if (!answer.ok && !quiet) toast(answer.message);
    else if (answer.ok && text) toast(typeof text === "function" ? text(answer) : text, answer.undo.length > 0);
    return answer;
  });
  const change = async (steps, text) => { const answer = await ask("change", { steps }, { text }); if (answer) redraw(true); return answer; };
  async function undoIt() {
    await flush();
    const last = kept.past.pop();
    if (!last) return toast("Nothing to undo");
    const answer = await ask("change", { steps: last.steps }, { quiet: true });
    if (!answer) return;
    // Undoing is done with, not something to undo in turn.
    if (answer.undo.length) kept.past.pop();
    toast(answer.ok ? "Undone" : `That can't be undone. ${answer.message}`);
    redraw(true);
  }
  const edit = (ids, set, text) => change(ids.map((id) => ({ do: "edit", id, set })), text);

  function moveSteps(ids, status) {
    return ids.map((id) => {
      const t = byId(id);
      // What's due today stays under Needs you, so moving it away takes its date with it.
      return { do: "edit", id, set: { status, ...(status !== "done" && !isDone(t) && pressing(t) ? { due: null } : {}) } };
    });
  }
  function move(ids, status, more = []) {
    const free = status === "done" ? S.tasks.filter((t) => !isDone(t) && !ids.includes(t.id) && holds(t).length && holds(t).every((b) => ids.includes(b.id))) : [];
    const steps = moveSteps(ids, status), t = byId(ids[0]), undated = steps.some((s) => s.set.due === null);
    const held = ids.length === 1 && ["next", "doing", "inbox"].includes(status) && holds(t)[0];
    const text = many(ids) + (status === "done" ? (ids.length > 1 ? " done" : " is done") : ` moved to ${NAME[status]}`)
      + (undated ? ", and the date is gone" : "") + (held ? `, but it still waits for ${held.label}` : "")
      + (free.length ? `. ${quoted(free[0])}${free.length > 1 ? ` and ${free.length - 1} more` : ""} can start now` : "");
    sel.clear();
    return change([...steps, ...more], text);
  }
  function finish(id) {
    const t = byId(id);
    if (!t) return;
    if (isDone(t)) return move([id], "next");
    const list = seen(), i = list.indexOf(t);
    if (at === id) at = (list[i + 1] ?? list[i - 1])?.id ?? null;
    refs.list.querySelector(`.task[data-id="${id}"]`)?.classList.add("is-done");
    // The circle fills before the row leaves.
    setTimeout(() => byId(id) && move([id], "done"), still() ? 0 : 340);
  }
  const dated = (ids, due) => edit(ids, { due }, many(ids) + (due ? ` due ${inWords(due)}` : ` ${ids.length > 1 ? "have" : "has"} no date now`));
  const ranked = (ids, priority) => edit(ids, { priority }, `${many(ids)}: ${priority} priority`);
  const remove = (ids) => { const text = `${many(ids)} deleted`; sel.clear(); return edit(ids, { status: "dropped" }, text); };
  async function ticked(id, sub) {
    const answer = await change([{ do: "subtask", id, sub: sub.id, set: { done: !sub.done } }]);
    const t = byId(id);
    if (answer?.ok && !sub.done && t && !isDone(t) && t.subtasks.every((s) => s.done)) toast(`Every subtask of ${quoted(t)} is done`, true);
  }
  const agentNow = () => (S.agents.includes(kept.agent) ? kept.agent : S.agents[0]);
  const agentName = (a) => AGENTS[a] ?? a;
  const begun = new Set();
  async function start(id) {
    // A second press while the first is on its way would only hear that an agent is on it already.
    if (begun.has(id)) return;
    begun.add(id);
    try {
      await flush();
      const answer = await ask("start", { id, agent: agentNow() }, { text: (a) => a.message });
      if (answer) redraw(true);
    } finally { begun.delete(id); }
  }

  // The list and the board
  const button = (text, onclick, more = {}) => el("button", { type: "button", onclick, ...more }, text);
  function ring(t) {
    const n = t.subtasks.length, d = t.subtasks.filter((s) => s.done).length, round = 62.8;
    return svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("circle", { class: "tr", cx: 12, cy: 12, r: 10 }),
      d > 0 && svg("circle", { class: "pr", cx: 12, cy: 12, r: 10, "stroke-dasharray": round, "stroke-dashoffset": round * (1 - d / n) }),
      svg("circle", { class: "fi", cx: 12, cy: 12, r: 11 }), svg("path", { class: "ti", d: "M7.5 12.5l3 3 6-6.5" }));
  }
  const box = (t, s, from) => el("button", { type: "button", class: "box", role: "checkbox", "data-f": `${from}${t.id}-${s.id}`, "aria-checked": String(s.done), "aria-label": s.title, onclick: () => ticked(t.id, s) }, el("i", {}, icon("tick")));
  const PR = /^https:\/\/[^/\s]+\/.+\/pull\/(\d+)/;
  const prLink = (run, cls) => { const m = PR.exec(run.pr); return m && el("a", { class: cls, href: run.pr, target: "_blank", rel: "noreferrer" }, `Open #${m[1]}`); };
  const agentsLink = (cls) => el("a", { class: cls, href: "/?q=packs+agents" }, "Open session");
  function under(t) {
    if (isDone(t)) return undefined;
    if (t.run?.is === "on") return el("small", { class: "sub live" }, `${agentName(t.run.by)} is on it${t.run.since ? `, ${ago(t.run.since)}` : ""}`);
    if (t.run?.is === "back") return el("small", { class: "sub warn" }, `${agentName(t.run.by)} handed it back`);
    const held = holds(t)[0];
    if (held) return el("small", { class: "sub" }, `After ${held.label} ${held.title}`);
    if (t.status === "waiting" && t.waitingOn) return el("small", { class: "sub" }, `For ${t.waitingOn}`);
    return t.notes ? el("small", { class: "sub" }, plain(t.notes)) : undefined;
  }
  const canStart = (t) => t.repo && !t.private && !isDone(t) && t.run?.is !== "on" && S.agents.length > 0;
  function actions(t) {
    if (isDone(t)) return [];
    if (t.run?.is === "on") return [agentsLink()];
    const g = where(t), out = [];
    if (t.run?.is === "back") out.push(prLink(t.run));
    if (g === "inbox") out.push(button("Next", () => move([t.id], "next")), button("Later", () => move([t.id], "later")));
    if (pressing(t)) out.push(button("Tomorrow", () => dated([t.id], day(1))), nextDay("mon") !== day(1) && button("Monday", () => dated([t.id], nextDay("mon"))));
    if (canStart(t) && ["next", "doing", "needs"].includes(g)) out.push(button(`Start ${agentName(agentNow())}`, () => start(t.id)));
    return out.filter(Boolean);
  }
  function task(t) {
    const n = t.subtasks.length, d = t.subtasks.filter((s) => s.done).length, isOpen = kept.steps.has(t.id), acts = actions(t), ticks = sel.size > 0;
    return el("li", { "data-id": t.id, draggable: "true", class: ["task", isDone(t) && "is-done", sel.has(t.id) && "sel", (at === t.id || open === t.id) && "at"].filter(Boolean).join(" ") },
      el("button", { type: "button", class: `ring ${t.priority}`, "data-f": `r${t.id}`, title: ticks ? "Tick" : isDone(t) ? "Not done after all" : "Done", "aria-label": `${ticks ? "Tick" : isDone(t) ? "Not done" : "Done"}: ${t.title}`, onclick: () => (sel.size ? tick(t.id) : finish(t.id)) }, ring(t)),
      el("button", { type: "button", class: "what", "data-f": `w${t.id}`, onclick: (e) => (e.ctrlKey || e.metaKey || e.shiftKey ? tick(t.id, e.shiftKey) : show(t.id)) },
        el("span", { class: "t" }, t.kind !== "task" && el("b", { class: "kind" }, KINDS[t.kind]), el("span", {}, t.title)), under(t)),
      el("div", { class: "side" }, acts.length > 0 && el("div", { class: "acts" }, acts),
        n > 0 && el("button", { type: "button", class: "steps", "data-f": `s${t.id}`, "aria-expanded": String(isOpen), "aria-label": `${d} of ${n} subtasks done`, onclick: () => unfold(t.id) }, `${d} of ${n}`, icon("go", "turn")),
        t.private && el("small", {}, "Private"),
        t.repo && el("small", {}, repoName(t.repo)),
        t.due && !isDone(t) && el("small", { class: far(t.due) < 0 ? "bad" : far(t.due) === 0 ? "warn" : "" }, says(t.due)),
        t.priority !== "normal" && bars(t.priority)),
      isOpen && n > 0 && el("ul", { class: "subs" }, t.subtasks.map((s) => el("li", {}, box(t, s, "b"), el("span", { class: s.done ? "off" : "" }, s.title)))));
  }
  const unfold = (id) => { kept.steps.has(id) ? kept.steps.delete(id) : kept.steps.add(id); draw(); };
  function tick(id, span) {
    const list = seen().map((t) => t.id);
    if (span && at !== null) {
      const [a, b] = [list.indexOf(at), list.indexOf(id)].sort((x, y) => x - y);
      for (const i of list.slice(Math.max(0, a), b + 1)) sel.add(i);
    } else if (!sel.delete(id)) sel.add(id);
    at = id;
    draw();
  }
  function groupOf([g, name]) {
    const list = inGroup(g), board = look.view === "board";
    if (!list.length && (q.trim() || only || !(g === "next" || (board && ["doing", "waiting", "later"].includes(g))))) return [];
    const fold = folds(g), isOpen = !fold || kept.shown.has(g), count = el("small", {}, list.length > 3 || board || fold ? String(list.length) : "");
    return el("section", { "data-g": g },
      el("h2", {}, fold ? button([icon("go", "turn"), name, count], () => { isOpen ? kept.shown.delete(g) : kept.shown.add(g); draw(); }, { "aria-expanded": String(isOpen), "data-f": `g${g}` }) : [name, count]),
      isOpen && (list.length ? el("ul", { class: "rows" }, list.map(task)) : el("p", { class: "none" }, g === "next" ? "Nothing next. Bring something up from Later." : "Drop a task here.")));
  }

  function draw() {
    // A row on its way somewhere has to stay the one that was picked up.
    if (drag) { waiting = true; return; }
    const focus = refs.list.contains(document.activeElement) && document.activeElement.dataset.f, x = refs.list.scrollLeft;
    const was = new Map([...refs.list.querySelectorAll(".task")].map((e) => [e.dataset.id, e.getBoundingClientRect()]));
    const some = GROUPS.some(([g]) => inGroup(g).length);
    refs.list.replaceChildren(...(!S.tasks.length ? [el("p", { class: "none" }, "Nothing here yet. Type what you need to do and press Enter.")]
      : !some ? [el("p", { class: "none" }, only ? "Nothing on this day." : "No task has all of those words.")]
      : GROUPS.flatMap(groupOf)));
    refs.list.scrollLeft = x;
    if (focus) refs.list.querySelector(`[data-f="${focus}"]`)?.focus({ preventScroll: true });
    if (!still() && was.size && was.size < 200) {
      for (const e of refs.list.querySelectorAll(".task")) {
        const a = was.get(e.dataset.id), b = e.getBoundingClientRect();
        if (!a) motion.animate(e, [{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], 260);
        else if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > 2) motion.animate(e, [{ transform: `translate(${a.x - b.x}px,${a.y - b.y}px)` }, { transform: "none" }], 380);
      }
    }
    refs.page.className = `tasks ${look.view}${open ? " open" : ""}`;
    for (const b of refs.views.children) b.setAttribute("aria-pressed", String(b.dataset.v === look.view));
    refs.dayOff.hidden = !only;
    if (only) refs.dayOff.textContent = only === "late" ? "Late" : says(only);
    refs.stale.hidden = !stale;
    refs.stale.textContent = stale;
    several();
    land();
  }
  let barFor = "";
  function several() {
    const ids = [...sel], key = ids.join();
    if (key === barFor) return;
    barFor = key;
    refs.bar.replaceChildren(...(ids.length ? [
      el("span", {}, `${ids.length} ticked`),
      ...["done", "next", "waiting", "later"].map((s) => button(NAME[s], () => move(ids, s))),
      el("select", { "aria-label": "Priority", onchange: (e) => { sel.clear(); void ranked(ids, e.target.value); }, value: "" }, el("option", { value: "" }, "Priority"), PRIO.map((p) => el("option", { value: p }, cap(p)))),
      el("select", { "aria-label": "Due", onchange: (e) => { sel.clear(); void dated(ids, e.target.value === "none" ? null : e.target.value); }, value: "" }, el("option", { value: "" }, "Due"), [["Today", day()], ["Tomorrow", day(1)], ["Monday", nextDay("mon")], ["No date", "none"]].map(([n, v]) => el("option", { value: v }, n))),
      button("Delete", () => remove(ids)),
      button(icon("x"), () => { sel.clear(); draw(); }, { "aria-label": "Untick all" }),
    ] : []));
    if (Boolean(ids.length) !== refs.bar.matches(":popover-open")) over(refs.bar, ids.length > 0);
  }

  // The ridge: a day is as high as what's due on it, and more for what matters more.
  let heights = [], goal = [], cells = [], frame;
  const phone = () => refs.sky.clientWidth <= 640;
  function land() {
    const late = S.tasks.some((t) => !isDone(t) && t.due && far(t.due) < 0);
    cells = [...(late ? ["late"] : []), ...Array.from({ length: phone() ? 6 : 14 }, (_, i) => day(i))];
    const focus = refs.days.contains(document.activeElement) && document.activeElement.dataset.d, high = refs.sky.clientHeight;
    const due = (d) => S.tasks.filter((t) => !isDone(t) && t.due && (d === "late" ? far(t.due) < 0 : t.due === d));
    goal = cells.map((d, i) => 72 + [7, 2, 10, 4, 12, 3, 8, 1, 9, 5, 11, 2, 6, 9, 4][i % 15] + Math.min(72, due(d).reduce((s, t) => s + [34, 28, 20, 14][PRIO.indexOf(t.priority)], 0)));
    refs.days.style.setProperty("--n", cells.length);
    refs.days.replaceChildren(...cells.map((d, i) => {
      const list = due(d), flags = el("span", { class: "flags" }, list.slice(0, 5).map((t) => el("i", { class: t.priority })));
      flags.style.bottom = `${Math.min(goal[i] + 10, high - 20)}px`;
      return el("button", { type: "button", class: `day${d === S.today ? " now" : ""}`, "data-d": d, "aria-pressed": String(only === d), title: list.slice(0, 12).map((t) => t.title).join("\n") || "Nothing due", "aria-label": `${d === "late" ? "Late" : says(d)}, ${list.length} due`, onclick: () => { only = only === d ? null : d; draw(); } },
        flags, el("span", { class: d === "late" ? "bad" : "" }, d === "late" ? "Late" : d === S.today ? "Today" : LONG[weekday(d)].slice(0, 3)), el("b", {}, d === "late" ? String(list.length) : String(+d.slice(8))));
    }));
    if (focus) refs.days.querySelector(`[data-d="${focus}"]`)?.focus({ preventScroll: true });
    const from = heights.length === goal.length ? heights.slice() : goal.map(() => 40), began = performance.now();
    cancelAnimationFrame(frame);
    const go = (now) => {
      const k = still() || signal.aborted ? 1 : Math.min(1, Math.max(0, (now - began) / 520)), e = 1 - (1 - k) ** 3;
      heights = goal.map((g, i) => from[i] + (g - from[i]) * e);
      paint();
      if (k < 1) frame = requestAnimationFrame(go);
    };
    go(began);
  }
  function paint() {
    const W = refs.sky.clientWidth, T = refs.sky.clientHeight, w = W / heights.length;
    if (!W) return;
    [...refs.ridge.children].forEach((path, l) => {
      const lift = [44, 22, 0][l], sx = [w * .42, -w * .3, 0][l], pts = [[-w, heights[0] * .8 + lift]];
      heights.forEach((h, i) => {
        const x = w * (i + .5) + sx, b = heights[i - 1] ?? h * .9;
        pts.push([x - w * .5, Math.min(h, b) * .84 + lift + [8, -4, 0][l] * (i % 3 - 1)], [x, h * [.86, .93, 1][l] + lift + [6, -7, 0][l] * (i % 2 ? 1 : -1)]);
      });
      pts.push([W + w, heights.at(-1) * .7 + lift]);
      let d = `M${pts[0][0]} ${T - pts[0][1]}`;
      for (let i = 1; i < pts.length; i++) {
        const [a, b] = [pts[i - 1], pts[i]], m = (a[0] + b[0]) / 2;
        d += `C${m} ${T - a[1]} ${m} ${T - b[1]} ${b[0]} ${T - b[1]}`;
      }
      path.setAttribute("d", `${d}V${T}H${-w}Z`);
    });
  }

  // What's typed in the pane is saved a moment later, and right away when the person moves on.
  // A draft: what's written, and `was`, what the task said when it was begun.
  let saver;
  const keyOf = (id, field, sub) => [id, field, sub].filter((k) => k !== undefined).join(":");
  const written = (id, field, sub, now) => kept.drafts.get(keyOf(id, field, sub))?.text ?? now;
  function type(id, field, sub, was, text) {
    const key = keyOf(id, field, sub), d = kept.drafts.get(key) ?? { id, field, sub, was };
    d.text = text;
    kept.drafts.set(key, d);
    clearTimeout(saver);
    saver = setTimeout(flush, 700);
  }
  const stepFor = (d, sure) => (d.sub === undefined
    ? { do: "edit", id: d.id, set: { [d.field]: d.text }, ...(sure ? {} : { was: { [d.field]: d.was } }) }
    : { do: "subtask", id: d.id, sub: d.sub, set: { title: d.text }, ...(sure ? {} : { was: d.was }) });
  const mayKeep = (d) => !d.clash && (d.field === "notes" || d.field === "waitingOn" || d.text.trim());
  async function save(key, sure) {
    const d = kept.drafts.get(key);
    if (!d || d.text === d.was) return void kept.drafts.delete(key);
    const sent = d.text, answer = await ask("change", { steps: [stepFor(d, sure)] }, { quiet: true, key: d.sub === undefined ? key : undefined });
    if (!answer) return;
    if (!answer.ok) {
      d.clash = answer.message;
      if (!answer.changed) toast(answer.message);
      return pane(true);
    }
    const t = byId(d.id), now = d.sub === undefined ? t?.[d.field] : t?.subtasks.find((s) => s.id === d.sub)?.title;
    if (d.text === sent || now === undefined) kept.drafts.delete(key);
    else Object.assign(d, { was: now, clash: undefined });
    draw();
  }
  async function flush() {
    clearTimeout(saver);
    for (const [key, d] of [...kept.drafts]) if (mayKeep(d)) await save(key);
  }
  /** On the way out. What isn't taken, or gets no answer, is there again when the person comes back. */
  function lastWords() {
    for (const [key, d] of [...kept.drafts]) {
      if (d.clash) continue;
      kept.drafts.delete(key);
      if (!mayKeep(d) || d.text === d.was) continue;
      const back = (clash) => { if (!kept.drafts.has(key)) kept.drafts.set(key, { ...d, clash }); };
      void fetch("/call/tasks/change", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ steps: [stepFor(d)] }) })
        .then((r) => r.text()).then((text) => { const { ok, message } = JSON.parse(text.split("\n")[0]).value; if (!ok) back(message); }).catch(() => back());
    }
  }
  on(window, "pagehide", lastWords);
  signal.addEventListener("abort", () => { clearTimeout(saver); clearTimeout(toastTimer); cancelAnimationFrame(frame); kept.line = refs.line.value; lastWords(); });

  function show(id) {
    if (open !== id) { void flush(); editing = false; }
    open = at = id;
    redraw(true);
    if (small.matches) refs.pane.querySelector(".x").focus();
  }
  function shutPane() { open = null; editing = false; }
  function shut() {
    const id = open;
    void flush();
    shutPane();
    redraw(true);
    refs.list.querySelector(`[data-f="w${id}"]`)?.focus();
  }
  const grow = (node) => { node.style.height = "auto"; node.style.height = `${node.scrollHeight}px`; };
  /** On a narrow window the pane lies over the page, and what's under it can't be reached. */
  function lay() {
    const cover = Boolean(open) && small.matches;
    for (const node of [refs.sky, refs.add, refs.hints, refs.tools, refs.list, refs.keys]) node.inert = cover;
    if (cover) { refs.pane.popover = "manual"; if (!refs.pane.matches(":popover-open")) refs.pane.showPopover(); }
    else refs.pane.removeAttribute("popover");
  }
  const writing = () => refs.pane.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
  let late = false;
  /** `mine`: something was pressed here. Otherwise it waits for whoever is writing. */
  function pane(mine) {
    const t = open && byId(open), p = refs.pane, top = p.scrollTop, fresh = p.hidden;
    if (t && !mine && writing()) { late = true; return; }
    late = false;
    p.hidden = !t;
    lay();
    if (!t) return p.replaceChildren();
    const had = p.contains(document.activeElement) ? document.activeElement : null, focus = had?.dataset.f, caret = had && "selectionStart" in had ? [had.selectionStart, had.selectionEnd] : null;
    const n = t.subtasks.length, d = t.subtasks.filter((s) => s.done).length;
    const typed = (field, sub, was) => (e) => type(t.id, field, sub, was(), e.target.value);
    const now = (field) => () => byId(t.id)?.[field] ?? "";
    const pick = (name, options, is, fn) => el("div", { class: "seg", role: "group", "aria-label": name }, options.map(([v, ...what]) => button(what, () => fn(v), { "aria-pressed": String(v === is), "data-f": `${name}${v}` })));
    const clash = (field, sub) => {
      const key = keyOf(t.id, field, sub), it = kept.drafts.get(key);
      return it?.clash && el("div", { class: "clash" }, el("small", { class: "warn" }, `${it.clash} What you wrote isn't saved.`),
        button("Save mine", async () => { it.clash = undefined; await save(key, true); redraw(true); }, { class: "soft" }), button("Take the other", () => { kept.drafts.delete(key); redraw(true); }, { class: "soft" }));
    };
    const title = el("textarea", { class: "title", "data-f": "title", rows: 1, maxlength: S.limits.title, "aria-label": "Title", value: written(t.id, "title", undefined, t.title), oninput: (e) => { e.target.value = e.target.value.replace(/\n/g, " "); grow(e.target); typed("title", undefined, now("title"))(e); }, onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); } }, onblur: (e) => { if (!e.target.value.trim()) { kept.drafts.delete(keyOf(t.id, "title")); e.target.value = byId(t.id)?.title ?? ""; } } });
    const due = [[null, "None"], [day(), "Today"], [day(1), "Tomorrow"], [nextDay("mon"), "Monday"]].filter(([v], i, all) => all.findIndex((x) => x[0] === v) === i);
    const others = S.tasks.filter((o) => o.id !== t.id && !isDone(o) && !t.after.includes(o.id) && !o.after.includes(t.id));
    const addMore = async (text) => {
      const titles = listed(text);
      if (!titles.length) return;
      refs.pane.querySelector("[data-f=newsub]").value = "";
      await change([{ do: "subtasks.add", id: t.id, titles }]);
    };
    const notes = written(t.id, "notes", undefined, t.notes), showNotes = notes && !editing && !kept.drafts.get(keyOf(t.id, "notes"))?.clash;
    const editNotes = () => { editing = true; pane(true); p.querySelector("[data-f=notes]").focus(); };
    const repos = [...new Set([...(t.repo ? [t.repo] : []), ...S.repos])];
    const agent = isDone(t) ? undefined
      : t.run?.is === "on" ? [el("p", {}, el("span", { class: "live" }, `${agentName(t.run.by)} is on it${t.run.since ? `, ${ago(t.run.since)}` : ""}`)), agentsLink("soft")]
      : !S.agents.length ? undefined
      : t.private ? [el("p", {}, "It's private, so it can't be handed to an agent.")]
      : !t.repo ? [el("p", {}, "Choose a repo to hand it to an agent.")]
      : [el("p", {}, t.run?.is === "back" ? `${agentName(t.run.by)} handed it back.` : "An agent gets the notes and the subtasks."), t.run?.is === "back" && prLink(t.run, "soft"),
        S.agents.length > 1 && el("select", { "data-f": "agent", "aria-label": "Agent", onchange: (e) => { kept.agent = e.target.value; redraw(true); }, value: agentNow() }, S.agents.map((a) => el("option", { value: a }, agentName(a)))),
        button(S.agents.length > 1 ? "Start" : `Start ${agentName(agentNow())}`, () => start(t.id), { class: "go", "data-f": "start" })];

    p.replaceChildren(...[
      el("div", { class: "top" }, el("a", { class: "id", href: `/?q=packs+tasks+show+${t.label}`, title: "Its own page" }, t.label), t.private && el("small", {}, "Private"),
        el("select", { "data-f": "kind", "aria-label": "Type", onchange: (e) => edit([t.id], { kind: e.target.value }), value: t.kind }, Object.entries(KINDS).map(([k, name]) => el("option", { value: k }, name))),
        button(isDone(t) ? "Not done after all" : "Done", async () => { await flush(); finish(t.id); }, { class: "soft", "data-f": "done" }), button(icon("x"), shut, { class: "x", "aria-label": "Close" })),
      title, clash("title"),
      el("div", { class: "f" },
        el("span", {}, "Where"), pick("Where", ["doing", "next", "waiting", "later"].map((s) => [s, NAME[s]]), t.status, (v) => move([t.id], v)),
        ...(t.status === "waiting" ? [el("span", {}, "For"), el("div", {}, el("input", { "data-f": "who", "aria-label": "Waiting for", maxlength: 120, placeholder: "Who or what", value: written(t.id, "waitingOn", undefined, t.waitingOn), oninput: typed("waitingOn", undefined, now("waitingOn")) }), clash("waitingOn"))] : []),
        el("span", {}, "Priority"), pick("Priority", PRIO.map((x) => [x, bars(x), cap(x)]), t.priority, (v) => ranked([t.id], v)),
        el("span", {}, "Due"), el("div", { class: "after" }, pick("Due", due, t.due, (v) => dated([t.id], v)), el("input", { type: "date", "data-f": "date", "aria-label": "Another date", value: t.due ?? "", onchange: (e) => { const v = e.target.value; if (!v || v >= "2000") void dated([t.id], v || null); } })),
        ...(repos.length ? [el("span", {}, "Repo"), el("select", { "data-f": "repo", "aria-label": "Repo", onchange: (e) => edit([t.id], { repo: e.target.value }), value: t.repo }, el("option", { value: "" }, "None"), repos.map((r) => el("option", { value: r }, repoName(r))))] : []),
        el("span", {}, "After"), el("div", { class: "after" }, t.after.map(byId).filter(Boolean).map((b) => button(`${b.label} ${b.title.length > 24 ? `${b.title.slice(0, 22)}…` : b.title}`, () => change([{ do: "after", id: t.id, other: b.id, waits: false }]), { class: "chip", title: "Take away", "data-f": `after${b.id}` })),
          el("select", { "data-f": "after", "aria-label": "Has to wait for", onchange: (e) => change([{ do: "after", id: t.id, other: +e.target.value, waits: true }]), value: "" }, el("option", { value: "" }, t.after.length ? "Another" : "Nothing"), others.map((o) => el("option", { value: o.id }, `${o.label} ${o.title.slice(0, 80)}`))))),
      el("div", {}, el("h3", {}, "Notes", showNotes && button("Edit", editNotes, { "data-f": "edit" })),
        showNotes ? el("div", { class: "md", onclick: (e) => { if (!e.target.closest("a") && !getSelection().toString()) editNotes(); } }, markdown(notes))
          : el("textarea", { class: "notes", "data-f": "notes", "aria-label": "Notes", maxlength: S.limits.notes, placeholder: "Anything worth remembering. Markdown works.", value: notes, onfocus: () => { editing = true; }, oninput: typed("notes", undefined, now("notes")), onblur: () => { editing = false; } }),
        clash("notes")),
      el("div", {}, el("h3", {}, "Subtasks", n > 0 && el("small", {}, `${d} of ${n}`), n > 0 && bar(d / n)),
        el("ul", { class: "subs edit" }, t.subtasks.map((s) => el("li", {}, box(t, s, "p"),
          el("div", { class: "grow" }, el("input", { class: `st${s.done ? " off" : ""}`, "data-f": `st${s.id}`, "aria-label": "Subtask", maxlength: S.limits.title, value: written(t.id, "subtask", s.id, s.title),
            oninput: typed("subtask", s.id, () => byId(t.id)?.subtasks.find((x) => x.id === s.id)?.title ?? s.title),
            onblur: (e) => { if (!e.target.value.trim()) { kept.drafts.delete(keyOf(t.id, "subtask", s.id)); e.target.value = s.title; } },
            onkeydown: (e) => {
              if (e.key === "Enter") { e.preventDefault(); p.querySelector("[data-f=newsub]").focus(); }
              if (e.key === "Backspace" && !e.target.value) { e.preventDefault(); kept.drafts.delete(keyOf(t.id, "subtask", s.id)); p.querySelector("[data-f=newsub]").focus(); void change([{ do: "subtask", id: t.id, sub: s.id, set: null }], "Subtask removed"); }
            } }), clash("subtask", s.id)),
          button(icon("go"), async () => { await flush(); await change([{ do: "own", id: t.id, sub: s.id }], `“${s.title.slice(0, 40)}” is a task of its own`); }, { class: "x", title: "Make it a task of its own", "aria-label": `Make it a task of its own: ${s.title}` }),
          button(icon("x"), () => { kept.drafts.delete(keyOf(t.id, "subtask", s.id)); void change([{ do: "subtask", id: t.id, sub: s.id, set: null }], "Subtask removed"); }, { class: "x", title: "Remove", "aria-label": `Remove ${s.title}` })))),
        n < S.limits.subtasks && el("input", { class: "newsub", "data-f": "newsub", "aria-label": "New subtask", placeholder: "Add a subtask, or paste a list", value: had?.dataset.f === "newsub" ? had.value : "",
          onkeydown: (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); void addMore(e.target.value); } },
          onpaste: (e) => { const text = e.clipboardData.getData("text"); if (text.trim().includes("\n")) { e.preventDefault(); void addMore(text); } } })),
      agent && el("div", { class: "agent" }, agent),
      el("div", { class: "log" }, t.events.slice(0, 6).map((e) => el("small", {}, `${e.text}, ${moment(e.at)}`))),
      el("div", { class: "end" }, !isDone(t) && S.tasks[0] !== t && button("Put first", () => change([{ do: "place", id: t.id, before: S.tasks[0].id }], `${quoted(t)} is first in your own order`), { class: "soft" }), button("Delete", () => remove([t.id]), { class: "soft" })),
    ].flat().filter(Boolean));
    grow(title);
    p.scrollTop = top;
    if (focus) {
      const node = p.querySelector(`[data-f="${focus}"]`);
      node?.focus({ preventScroll: true });
      if (caret && caret[0] !== null) try { node?.setSelectionRange(...caret); } catch { /* A date has no caret. */ }
    }
    if (fresh) motion.animate(p, [{ opacity: 0, transform: "translateX(18px)" }, { opacity: 1, transform: "none" }], 240);
  }
  const bar = (part) => { const i = el("i"); i.style.width = `${100 * part}%`; return el("span", { class: "bar" }, i); };
  function redraw(mine) { draw(); pane(mine); }

  // The line a new task is written in
  function reading() {
    const box = refs.line, v = box.value;
    if (!v.trim()) kept.off.clear();
    box.style.height = "";
    if (v) box.style.height = `${box.scrollHeight}px`;
    const p = parse(v), before = [...refs.read.children].map((x) => x.textContent);
    const chips = [["kind", p.kind && KINDS[p.kind]], ["repo", p.repo && repoName(p.repo)], ["priority", p.priority && cap(p.priority)], ["waitingOn", p.waitingOn && `Waiting for ${p.waitingOn}`], ["later", p.later && "Later"], ["due", p.due && says(p.due)], ["private", p.private && "Private"]]
      .filter(([, name]) => name).map(([k, name]) => button([k === "priority" && bars(p.priority), name].filter(Boolean), () => { kept.off.add(k); reading(); box.focus(); }, { class: "chip", title: "Keep it as words" }));
    if (p.subtasks.length) chips.push(el("small", {}, p.subtasks.length + (p.subtasks.length > 1 ? " subtasks" : " subtask")));
    refs.read.replaceChildren(...chips);
    for (const c of chips) if (!before.includes(c.textContent)) motion.animate(c, [{ opacity: 0, transform: "scale(.7)" }, { opacity: 1, transform: "none" }], 220);
    refs.go.hidden = !v.trim();
    refs.hints.hidden = Boolean(v) || (document.activeElement !== box && S.tasks.length > 0);
  }
  let adding = false;
  async function add() {
    const v = refs.line.value;
    if (!v.trim() || adding) return;
    adding = true;
    const { title, subtasks, notes, later, private: own, ...set } = parse(v), status = set.waitingOn ? "waiting" : later ? "later" : "next";
    try {
      const answer = await ask("change", { steps: [{ do: "add", set: { ...set, title, notes, status }, subtasks, private: Boolean(own) }] }, { text: (a) => `Added to ${NAME[where(a.state.tasks.find((t) => t.id === a.made[0]))]}` });
      // What was written stays until it's in.
      if (!answer?.made.length) return;
      at = answer.made[0];
      q = refs.find.value = "";
      only = null;
      if (later) kept.shown.add("later");
      if (refs.line.value === v) refs.line.value = "";
      kept.off.clear();
      redraw(true);
      reading();
      refs.line.focus();
    } finally { adding = false; }
  }

  const option = (value, name) => el("option", { value }, name);
  const key = (keys, what) => el("span", {}, keys.split(" ").flatMap((k) => [el("kbd", {}, k), " "]), what);
  root.replaceChildren(refs.page = el("div", { class: "tasks" },
    refs.sky = el("div", { class: "sky" }, refs.ridge = svg("svg", { class: "ridge", "aria-hidden": "true" }, svg("path", { class: "far" }), svg("path", { class: "mid" }), svg("path", { class: "near" })), refs.days = el("div", { class: "days", role: "group", "aria-label": "The next two weeks" })),
    refs.add = el("form", { class: "add", onsubmit: (e) => { e.preventDefault(); void add(); } },
      refs.line = el("textarea", { class: "line", rows: 1, "aria-label": "New task", placeholder: "What needs doing?", value: kept.line, oninput: reading, onfocus: reading, onblur: () => setTimeout(() => signal.aborted || reading(), 150), onkeydown: (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void add(); } } }),
      refs.read = el("div", { class: "read" }), refs.go = el("button", { class: "go" }, "Add")),
    refs.hints = el("small", { class: "hints" }, "Try ", el("b", {}, "Call the bank fri"), ", ", el("b", {}, `bug: Login fails ${S.repos[0] ? `#${shortOf(S.repos[0])} ` : ""}!high`), " or ", el("b", {}, "Chairs, waiting for Kari"), ". Shift+Enter adds notes, and lines that start with ", el("b", {}, "-"), " become subtasks."),
    refs.stale = el("p", { class: "stale warn", role: "status", hidden: true }),
    refs.tools = el("div", { class: "tools" },
      refs.views = el("div", { class: "seg", role: "group", "aria-label": "View" }, ["list", "board"].map((v) => button(cap(v), () => { look.view = v; saveLook(); draw(); }, { "data-v": v }))),
      refs.find = el("input", { class: "find", type: "search", placeholder: "Find", "aria-label": "Find a task", oninput: (e) => { q = e.target.value; draw(); } }),
      refs.dayOff = button("", () => { only = null; draw(); }, { class: "chip", title: "Show every day" }),
      el("label", {}, "Order ", refs.sort = el("select", { onchange: (e) => { look.sort = e.target.value; saveLook(); draw(); }, value: look.sort }, option("own", "Mine"), option("prio", "Priority"), option("due", "Due")))),
    el("div", { class: "two" }, refs.list = el("div", { class: "list" }), refs.pane = el("div", { class: "pane", role: "region", "aria-label": "Task", hidden: true })),
    refs.keys = el("small", { class: "keys" }, key("n", "new"), key("/", "find"), key("j k", "move"), key("Enter", "open"), key("s", "subtasks"), key("p", "priority"), key("d", "done"), key("x", "tick several"), key("b", "board"), key("z", "undo")),
    refs.bar = el("div", { class: "float several", popover: "manual", role: "group", "aria-label": "The ticked tasks" }), refs.toast = el("div", { class: "float toast", popover: "manual", role: "status" })));

  on(refs.pane, "focusout", () => setTimeout(() => {
    if (signal.aborted || writing()) return;
    void flush().then(() => { if (!signal.aborted && !writing() && open) pane(); });
    if (late) pane();
  }, 120));

  // Dragging: on to a day, into another group, or to another place in one's own order.
  const clear = () => root.querySelectorAll(".over, .before").forEach((e) => e.classList.remove("over", "before"));
  const landed = () => {
    drag = null;
    clear();
    refs.days.classList.remove("lift");
    root.querySelector(".drag")?.classList.remove("drag");
    if (waiting) { waiting = false; draw(); }
  };
  const aim = (e) => {
    const d = e.target.closest?.(".day"), s = e.target.closest?.("section[data-g]");
    return !drag ? {} : d && d.dataset.d !== "late" ? { d } : s && s.dataset.g !== "needs" ? { s, row: e.target.closest(".task") } : {};
  };
  on(root, "dragstart", (e) => {
    const row = e.target.closest?.(".task");
    if (!row) return;
    drag = +row.dataset.id;
    row.classList.add("drag");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", "");
    // Once the browser has its picture of the row.
    setTimeout(() => drag && refs.days.classList.toggle("lift", refs.sky.getBoundingClientRect().bottom < 150));
  });
  on(root, "dragover", (e) => {
    if (!drag) return;
    clear();
    const { d, s, row } = aim(e);
    if (!d && !s) return;
    e.preventDefault();
    (d ?? (row && look.sort === "own" ? row : s)).classList.add(!d && row && look.sort === "own" ? "before" : "over");
  });
  on(root, "drop", (e) => {
    const { d, s, row } = aim(e), id = drag;
    if (!d && !s) return;
    e.preventDefault();
    const day = d?.dataset.d, g = s?.dataset.g, before = row ? +row.dataset.id : null;
    landed();
    const t = byId(id), ids = sel.has(id) ? [...sel] : [id];
    if (!t || before === id) return;
    if (day) { sel.clear(); return void dated(ids, day); }
    // Last in the group comes right after the one that's last there now.
    const place = look.sort === "own" ? [{ do: "place", id, before: before ?? after(inGroup(g).filter((x) => x !== t).at(-1), t) }] : [];
    if (where(t) !== g) return void move(ids, g, place);
    if (look.sort !== "own") return toast(`Order by Mine to move it within ${NAME[g]}`);
    void change(place, "Moved");
  });
  const after = (last, t) => { const rest = S.tasks.filter((x) => x !== t); return last ? rest[rest.indexOf(last) + 1]?.id ?? null : null; };
  on(document, "dragend", landed);

  // Before Dovre's own shortcuts, which leave alone what's taken here.
  on(document, "keydown", (e) => {
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open]")) return;
    const k = e.key, mine = root.contains(e.target), took = () => { e.preventDefault(); e.stopPropagation(); };
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
      if (k !== "Escape" || !mine) return;
      took();
      if (e.target === refs.find && q) { q = refs.find.value = ""; return draw(); }
      return e.target.blur();
    }
    if (k === "Escape") {
      if (sel.size) { took(); sel.clear(); return draw(); }
      if (open) { took(); return shut(); }
      if (only) { took(); only = null; return draw(); }
      return;
    }
    // Someone who turned single keys off in Dovre means here too, and after g the key is Dovre's.
    if (document.querySelector("#cx-keys input")?.checked === false || document.querySelector("#cx-prefix")?.hidden === false) return;
    if (k === "n" || k === "/") { took(); return (k === "n" ? refs.line : refs.find).focus(); }
    if (k === "b") { took(); look.view = look.view === "list" ? "board" : "list"; saveLook(); return draw(); }
    if (k === "z") { took(); return void undoIt(); }
    const list = seen(), i = list.findIndex((t) => t.id === at);
    if (k === "j" || k === "k") {
      if (!list.length) return;
      took();
      at = list[i < 0 ? 0 : Math.max(0, Math.min(list.length - 1, i + (k === "j" ? 1 : -1)))].id;
      if (open) { void flush(); open = at; editing = false; }
      redraw(true);
      const row = refs.list.querySelector(`[data-f="w${at}"]`);
      row?.focus({ preventScroll: true });
      return row?.scrollIntoView({ block: "nearest" });
    }
    if (i < 0) return;
    if (k === "d") { took(); finish(at); }
    else if (k === "x") { took(); tick(at); }
    else if (k === "p") { took(); void ranked([at], PRIO[(PRIO.indexOf(list[i].priority) + 3) % 4]); }
    else if (k === "s" && list[i].subtasks.length) { took(); unfold(at); }
  }, { capture: true });

  on(small, "change", () => { lay(); });
  on(document, "visibilitychange", () => { if (!document.hidden) void read(); });
  onChange(() => void read());
  let narrow = phone();
  const size = new ResizeObserver(() => { if (phone() !== narrow) { narrow = phone(); land(); } else paint(); });
  size.observe(refs.sky);
  signal.addEventListener("abort", () => size.disconnect());
  redraw();
  reading();
  // Written before the person left, and not saved then.
  void flush();
  const unsaved = [...kept.drafts.values()].find((d) => d.clash && byId(d.id));
  if (unsaved) toast(`What you wrote in ${quoted(byId(unsaved.id))} isn't saved. Open it to choose.`);
}
