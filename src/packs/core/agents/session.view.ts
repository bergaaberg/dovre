/** Talking to an agent: its conversation, what it's doing now, permission asks, a reply box. And starting a new one. Pages for ctx.page. */
import { html } from "hono/html";
import { dovreParts, NO, type Question, type Turn } from "../../../agents/conversation.ts";
import type { Copy } from "../../../agents/desk.ts";
import type { Queued } from "../../../agents/queue.ts";
import { HARNESSES, type HarnessId, type Run } from "../../../agents/runner.ts";
import { WORK, WORK_LABEL } from "../../../agents/workdir.ts";
import type { PageOpts } from "../../types.ts";
import { HARNESS_LABEL, harnessFields, modeShort, turnFields } from "../../../pages/models.ts";
import { optionsOf } from "../../../agents/harnesses/index.ts";
import type { Session } from "../../../sources/claude.ts";
import { type Child, Confirm, Empty, Grid2, Item, List, Notice, PageHeader, Panel, Pill, icon } from "../../../ui/kit.ts";
import { AUTO_LABEL } from "../../../agents/auto.ts";
import type { Need } from "../../../home/needs.ts";
import { type IssuePick, needPrompt } from "./picks.ts";
import { markdown } from "../../../ui/markdown.ts";
import { Ago, HARNESS_NAME, harnessTag, type MacStatus, macNotice, resumeCommand, safeUrl, trunc } from "../../../pages/parts.ts";
import { sandboxKind } from "../../../actions/sandbox.ts";
import type { TurnStat } from "../../../agents/latest.ts";
import { duration } from "../../../format.ts";
import type { Todo } from "../../../agents/todos.ts";

/** One tool call as a line; a subagent call (#240) reads as which agent it sent, and what for. */
function callLine(c: { name: string; detail: string; sub?: string }) {
  return c.sub ? html`<li class="call-sub"><code>subagent · ${c.sub}</code> <span class="t2">${c.detail}</span></li>` : html`<li><code>${c.name}</code> <span class="t2">${c.detail}</span></li>`;
}

const STATUS_WORD: Record<Todo["status"], string> = { done: "done", active: "under way", pending: "to do" };
const STATUS_CLASS: Record<Todo["status"], string> = { done: "plan-done", active: "plan-active", pending: "plan-pending" };

/** The agent's plan (#240): its to-do list or steps. The current one open, older ones folded to their count. */
function todosView(items: Todo[], current: boolean) {
  const done = items.filter((t) => t.status === "done").length;
  const head = html`Plan · ${done} of ${items.length} done`;
  const list = html`<ul class="todos">${items.map((t) => html`<li class="${STATUS_CLASS[t.status]}"><span class="sr-only">${STATUS_WORD[t.status]}: </span>${t.text}</li>`)}</ul>`;
  return current ? html`<div class="todos-card"><div class="who">${head}</div>${list}</div>` : html`<details><summary>${head}</summary>${list}</details>`;
}

/** The model's thinking (#240), folded: its own words, as plain text. */
function thinkingView(text: string, open = false) {
  return html`<details class="thinking"${open ? " open" : ""}><summary>Thought</summary><p class="thinking-text">${trunc(text, 4000)}</p></details>`;
}


/**
 * A question the agent put (AskUserQuestion), with the choices it offered. The newest one, when
 * nothing has happened since, can be answered here: the answer goes to the agent as the next
 * message (in a copy of the session when a terminal still has it open).
 */
function askView(questions: Question[], o: { sid: string; answerable: boolean; mode?: string; model?: string; effort?: string; inTerminal?: boolean }) {
  const qs = questions.map((q, i) => {
    const kind = q.multiSelect ? "checkbox" : "radio";
    const choices = q.options.map((op, j) =>
      o.answerable
        ? html`<label class="ask-o"><input type="${kind}" name="a${i}" value="${j}"><span><strong>${op.label}</strong>${op.description ? html`<span class="ask-d">${op.description}</span>` : ""}</span></label>`
        : html`<div class="ask-o"><span><strong>${op.label}</strong>${op.description ? html`<span class="ask-d">${op.description}</span>` : ""}</span></div>`,
    );
    return html`<fieldset class="ask-q"><legend>${q.header ? html`<span class="ask-h">${q.header}</span>` : ""}${q.question}${q.multiSelect ? html` <span class="t3">(pick any)</span>` : ""}</legend>${choices}${
      o.answerable ? html`<label class="ask-o other"><span class="t2">Something else</span><input type="text" name="o${i}" maxlength="500" placeholder="Your own answer"></label>` : ""
    }</fieldset>`;
  });
  if (!o.answerable) return html`<li class="turn-row ask" data-stop="2"><div class="ask-card"><div class="who">The agent asked</div>${qs}</div></li>`;
  return html`<li class="turn-row ask" data-stop="2"><form method="post" action="/agents/s/${o.sid}/answer" class="ask-card"><div class="who">The agent asks you</div>${qs}<input type="hidden" name="mode" value="${o.mode ?? "default"}"><input type="hidden" name="model" value="${o.model ?? ""}">${o.effort ? html`<input type="hidden" name="effort" value="${o.effort}">` : ""}<div class="buttons"><button type="submit" class="primary" data-busy="Sending">Answer</button>${
    o.inTerminal ? html`<span class="t3">Answering here continues a copy of the session; the terminal still shows the question.</span>` : ""
  }</div></form></li>`;
}

/**
 * One turn of the conversation. Messages read as a chat: mine in a bubble at the right, the agent's
 * as text with its tool calls as one quiet line; "Agent" and the time only where its run starts.
 */
function turnView(t: Turn, ask: { sid: string; answerable: boolean; mode?: string; model?: string; effort?: string; inTerminal?: boolean; /** This is the newest plan in the conversation. */ currentPlan?: boolean }, prev?: Turn) {
  if (t.role === "ask") return askView(t.questions, ask);
  if (t.role === "user") {
    // What Dovre wrote for me (started a copy, allowed calls) reads as a line; what I wrote, as a bubble.
    const d = dovreParts(t.text);
    const notes = html`${d.copy ? html`<li class="turn-row meta mine t3"><span>Copy started here${t.at ? html` · ${Ago(t.at)}` : ""}</span></li>` : ""}${
      d.allowed ? html`<li class="turn-row meta mine t3"><span>You allowed ${d.allowed.slice(0, 4).map((a, i) => html`${i ? ", " : ""}<code>${trunc(a, 90)}</code>`)}${d.allowed.length > 4 ? ` and ${d.allowed.length - 4} more` : ""}${t.at ? html` · ${Ago(t.at)}` : ""}</span></li>` : ""
    }`;
    if (!d.rest) return notes;
    return html`${notes}<li class="turn-row user" data-stop="1" data-stop-label="${trunc(d.rest, 120)}"><div class="bubble">${markdown(trunc(d.rest, 8000), { headingOffset: 3 })}</div>${t.at ? html`<div class="who">${Ago(t.at)}</div>` : ""}</li>`;
  }
  const starts = !prev || prev.role === "user" || prev.role === "ask";
  const who = starts ? html`<div class="who">Agent${t.role === "assistant" && t.at ? html` · ${Ago(t.at)}` : ""}</div>` : "";
  if (t.role === "todos") return html`<li class="turn-row tools${starts ? " first" : ""}">${who}${todosView(t.items, !!ask.currentPlan)}</li>`;
  if (t.role === "thinking") return html`<li class="turn-row tools${starts ? " first" : ""}">${who}${thinkingView(t.text)}</li>`;
  if (t.role === "assistant") return html`<li class="turn-row agent${starts ? " first" : ""}" data-stop="2">${who}<div class="bubble">${markdown(t.text, { headingOffset: 3 })}</div></li>`;
  const one = t.calls[0]!;
  return html`<li class="turn-row tools${starts ? " first" : ""}">${who}<details><summary>${t.calls.length === 1 ? html`<code>${one.sub ? `subagent · ${one.sub}` : one.name}</code> <span>${trunc(one.detail, 90)}</span>` : html`${t.calls.length} tool calls: ${[...new Set(t.calls.map((c) => (c.sub ? "subagent" : c.name)))].join(", ")}`}</summary><ul class="calls">${t.calls.map(callLine)}</ul></details></li>`;
}

/**
 * The calls a turn was refused, asked about together: each ticked, one click allows the ticked
 * ones (each exactly as refused, for the next turn only) and the agent goes on. "No" says so.
 */
function permissionCard(all: Extract<Run["events"][number], { t: "denied" }>[], run: Run, sessionId: string) {
  // A sandbox run skips permissions, so a refusal is Claude Code's own limit, and its container is gone: nothing to allow.
  if (run.sandbox)
    return html`<li class="turn-row">${Notice({
      tone: "warn",
      children: html`<p><strong>Refused inside the sandbox.</strong> The sandbox skips permissions, so this is a limit of Claude Code itself, most often a command that reaches outside the clone. The run has ended and takes no reply: start a new one that works inside the repo.</p>${all.map((d) => html`<pre class="output">${d.detail || d.spec}</pre>`)}`,
    })}</li>`;
  // Refused though this turn had it allowed: Claude Code refuses it whatever Dovre allows, so no Allow for it (#163).
  const again = all.filter((d) => run.allowed.includes(d.spec));
  const denied = all.filter((d) => !run.allowed.includes(d.spec));
  const stuck = again.length
    ? html`<li class="turn-row">${Notice({
        tone: "warn",
        children: html`<p><strong>Allowed, and refused again.</strong> Claude Code refuses some calls whatever Dovre allows, most often a command that touches a folder outside the project (like <code>/tmp</code>). Allowing it again won't help: tell the agent to work inside the repo instead.</p>${again.map((d) => html`<pre class="output">${d.detail || d.spec}</pre>`)}`,
      })}</li>`
    : "";
  if (!denied.length) return stuck;
  const what = denied.length === 1 ? `Wants to run ${denied[0]!.tool}` : `Wants to run ${denied.length} calls`;
  return html`${stuck}<li class="turn-row ask" data-stop="2"><form method="post" action="/agents/s/${sessionId}/allow" class="ask-card perm"><div class="who">${what}</div>${denied.map(
    (d) => html`<label class="ask-o"><input type="checkbox" name="spec" value="${d.spec}" checked><span><strong>${d.tool}</strong><pre class="output">${d.detail}</pre></span></label>`,
  )}${turnHidden(run)}<div class="buttons"><button type="submit" class="primary" data-busy="Allowing" data-hotkey="A" title="Each exactly as it was refused, for the next turn only (A)">${denied.length === 1 ? "Allow and go on" : "Allow ticked and go on"}</button><button type="submit" form="deny-${sessionId}" class="ghost">No</button></div></form><form method="post" action="/agents/s/${sessionId}/reply" id="deny-${sessionId}" hidden><input type="hidden" name="prompt" value="${NO}">${turnHidden(run)}</form></li>`;
}

/** What the last turn picked, so the next goes the same way. */
const turnHidden = (run: Pick<Run, "mode" | "model" | "effort">) =>
  html`<input type="hidden" name="mode" value="${run.mode}"><input type="hidden" name="model" value="${run.model}">${run.effort ? html`<input type="hidden" name="effort" value="${run.effort}">` : ""}`;

/** A turn's line once it ended (#241): what it cost, how long it took, what it changed in the checkout (linked to the diff). */
function statLine(t: Pick<TurnStat, "startedAt" | "endedAt" | "cost" | "diff">, diff?: string) {
  const d = t.diff;
  const changed = d ? (d.files ? html`${d.files} ${d.files === 1 ? "file" : "files"} <span class="add">+${d.add}</span> <span class="del">−${d.del}</span>` : "no changes") : "";
  const parts = [t.cost ? `$${t.cost.toFixed(3)}` : "", t.endedAt && t.endedAt > t.startedAt ? duration(t.endedAt - t.startedAt) : ""].filter(Boolean).join(" · ");
  if (!parts && !changed) return "";
  return html`<li class="turn-row meta t3">${parts}${parts && changed ? " · " : ""}${changed && diff && d?.files ? html`<a href="${diff}" title="What's changed in its checkout now">${changed}</a>` : changed}</li>`;
}

/**
 * Where each ended turn's line goes: before my next message after the one that started it. The
 * run shown live (`skip`) has its line after everything; a turn not found in the transcript has none.
 */
export function statsAt(turns: Turn[], stats: TurnStat[], skip?: string): Map<number, TurnStat[]> {
  const at = new Map<number, TurnStat[]>();
  const mine = turns.flatMap((t, i) => (t.role === "user" && t.at ? [{ i, ms: Date.parse(t.at) }] : []));
  let from = 0;
  for (const st of stats) {
    if (st.id === skip || !st.endedAt) continue;
    const u = mine.findIndex((m, k) => k >= from && m.ms >= st.startedAt - 5000 && m.ms <= st.endedAt!);
    if (u < 0) continue;
    from = u + 1;
    const next = mine[u + 1]?.i ?? turns.length;
    at.set(next, [...(at.get(next) ?? []), st]);
  }
  return at;
}

/** What the current run in Dovre is doing, after the transcript's turns. */
function liveRun(run: Run, sessionId: string, o: { askShown?: boolean; turnCost?: number; /** The transcript has this run's turns already: don't list its calls twice. */ written?: boolean; diff?: string } = {}) {
  const turnCostOf = o.turnCost ?? run.cost;
  // A run's question shows from the transcript when there is one; otherwise from the run itself.
  const asks = o.askShown ? [] : run.events.filter((e): e is Extract<Run["events"][number], { t: "ask" }> => e.t === "ask");
  const tools = o.written ? [] : run.events.filter((e) => e.t === "tool").slice(-6);
  // Its plan and its latest thought (#240), when no transcript shows them already.
  const plan = o.written ? undefined : (run.events.findLast((e) => e.t === "todos") as Extract<Run["events"][number], { t: "todos" }> | undefined);
  const thought = o.written || run.status !== "running" ? undefined : (run.events.findLast((e) => e.t === "thinking") as Extract<Run["events"][number], { t: "thinking" }> | undefined);
  // The same call refused twice is one ask.
  const denied = [...new Map(run.events.filter((e): e is Extract<Run["events"][number], { t: "denied" }> => e.t === "denied").map((d) => [d.spec, d])).values()];
  const errors = run.events.filter((e) => e.t === "error");
  const result = [...run.events].reverse().find((e) => e.t === "result") as Extract<Run["events"][number], { t: "result" }> | undefined;
  return html`${
    run.status === "running"
      ? html`<li class="turn-row agent live" data-stop="2"><div class="who"><span class="dot ok" aria-hidden="true"></span>Agent is working · ${run.sandbox ? "in a sandbox, without asking" : modeShort(run.mode, run.harness)}</div><div class="bubble">${thought ? thinkingView(thought.text) : ""}${run.partial ? markdown(run.partial, { headingOffset: 3 }) : !tools.length && !o.written && !thought ? html`<p class="t3">Thinking…</p>` : ""}${
          tools.length ? html`<ul class="calls" data-grow>${tools.map((e) => (e.t === "tool" ? callLine(e) : ""))}</ul>` : ""
        }${plan ? todosView(plan.items, true) : ""}</div></li>`
      : plan
        ? html`<li class="turn-row tools">${todosView(plan.items, true)}</li>`
        : ""
  }${errors.map((e) => (e.t === "error" ? html`<li class="turn-row">${Notice({ tone: "bad", children: html`<pre class="output">${e.text}</pre>` })}</li>` : ""))}${
    result?.error ? html`<li class="turn-row">${Notice({ tone: "bad", children: result.text || "The run ended with an error." })}</li>` : ""
  }${denied.length ? permissionCard(denied, run, sessionId) : ""}${asks.map((a, i) => askView(a.questions, { sid: sessionId, answerable: run.status !== "running" && i === asks.length - 1, mode: run.mode, model: run.model, effort: run.effort }))}${run.status !== "running" ? statLine({ startedAt: run.startedAt, endedAt: run.endedAt, cost: turnCostOf, diff: run.diff }, o.diff) : ""}`;
}

/**
 * What a sandbox run made, once it ended (#206): its commits, brought home as a branch of the
 * checkout, the files they change, the agent's last word, and "Open draft PR" or "Discard".
 */
function sandboxPanel(run: Run) {
  const out = run.out;
  const result = [...run.events].reverse().find((e) => e.t === "result") as Extract<Run["events"][number], { t: "result" }> | undefined;
  const said = result && !result.error && result.text.trim() ? html`<div class="bubble">${markdown(trunc(result.text, 8000), { headingOffset: 3 })}</div>` : "";
  const discard = (what: string) => Confirm({ kind: "sandbox.discard", action: `/agents/r/${run.id}/discard`, label: "Discard", danger: true, question: what });
  const cost = run.cost ? html` · $${run.cost.toFixed(2)}` : "";
  const blocked = run.blocked ?? [];
  const allow = run.sandbox?.allow ?? [];
  // The network (#208): what it was refused, and where the list it may reach lives.
  const net = blocked.length
    ? html`<details><summary>${blocked.length} host${blocked.length === 1 ? "" : "s"} refused</summary><ul class="calls">${blocked.map((h) => html`<li><code>${h}</code></li>`)}</ul><p class="t3">The sandbox reaches the model API${allow.length ? html` and ${allow.map((h, i) => html`${i ? ", " : ""}<code>${h}</code>`)}` : ""} only. To let it reach more, list hosts under <code>allow</code> in the repo's <code>.dovre/sandbox.json</code>.</p></details>`
    : "";
  if (run.discarded) return Panel({ title: "What it made", meta: html`discarded ${Ago(run.discarded)}${cost}`, children: html`${said}<p class="t3">${out?.state === "ready" && out.pr ? html`Its draft PR stays: <a href="${safeUrl(out.pr.url)}">#${out.pr.number}</a>. ` : ""}Its sandbox and branch are gone.</p>${net}` });
  if (!out || out.state === "collecting") return Panel({ title: "What it made", children: html`<p class="t3">Bringing its commits out of the sandbox…</p>` });
  if (out.state === "none") return Panel({ title: "What it made", meta: html`no commits${cost}`, actions: discard("Discard this run and its sandbox?"), children: html`${said}<p class="t3">It changed nothing.</p>${net}` });
  if (out.state === "failed") return Panel({ title: "What it made", meta: cost, actions: discard("Discard this run and its sandbox? Its commits go with it."), children: html`${said}${Notice({ tone: "bad", children: out.why })}${net}` });
  const add = out.files.reduce((n, f) => n + f.add, 0);
  const del = out.files.reduce((n, f) => n + f.del, 0);
  const n = out.commits.length;
  const actions = out.pr
    ? html`<a class="btn" href="${safeUrl(out.pr.url)}" target="_blank" rel="noopener">Draft PR #${out.pr.number}</a>`
    : html`${Confirm({ kind: sandboxKind(out), action: `/agents/r/${run.id}/pr`, label: "Open draft PR", question: html`Push <code>${out.branch}</code> to ${out.repo ?? "origin"} and open a draft PR from it?${out.ci ? html` It changes CI config, which runs with the repo's secrets once pushed.` : ""}` })}${discard(`Discard ${n} commit${n === 1 ? "" : "s"}? The branch ${out.branch} and the sandbox go.`)}`;
  return Panel({
    title: "What it made",
    meta: html`${n} commit${n === 1 ? "" : "s"} · ${out.files.length} file${out.files.length === 1 ? "" : "s"} +${add} −${del}${cost}`,
    actions,
    children: html`${out.ci && !out.pr ? Notice({ tone: "warn", children: html`<strong>It changed CI config.</strong> A push runs the repo's workflows with its secrets: read the diff before you open the PR.` }) : ""}${said}
<p class="t3">On branch <code>${out.branch}</code> of the checkout${out.repo ? html` (${out.repo})` : ""}${out.pr ? ", pushed" : ", not pushed"}.</p>
<ul class="calls">${out.commits.map((c) => html`<li><code>${c.sha.slice(0, 7)}</code> <span class="t2">${c.subject}</span></li>`)}</ul>
<details><summary>${out.files.length} file${out.files.length === 1 ? "" : "s"} changed</summary><ul class="calls">${out.files.map((f) => html`<li><code>${f.path}</code> <span class="t2">+${f.add} −${f.del}</span></li>`)}</ul></details>${net}`,
  });
}

export function agentPage(opts: { sessionId: string; session?: Session; turns: Turn[]; run?: Run; flash?: string; /** Started side by side with another harness (#242): the pair's id. */ pair?: string; /** Started here and ended: it can be cleared away. */ discardable?: boolean; /** What the newest turn cost by itself (src/agents/latest.ts). */ turnCost?: number; /** Written while it worked, waiting for the turn to end (src/agents/queue.ts). */ queued?: Queued[]; /** Hosted: the Mac's agents, online or not. */ mac?: MacStatus; /** What I send goes to a copy: a terminal has the session open. */ replyCopies?: boolean; /** Copies made of it from here. */ copies?: Copy[]; /** The session this one is a copy of. */ copyOf?: string; /** Local, in a checkout: its diff page (dovre#105). */ diff?: string; /** Its turns started here (#241). */ stats?: TurnStat[] }): PageOpts {
  const { sessionId, session: s, turns, run } = opts;
  const lines = statsAt(turns, opts.stats ?? [], run?.id);
  const linesAt = (i: number) => (lines.get(i) ?? []).map((t) => statLine(t, opts.diff));
  const running = run?.status === "running";
  const inTerminal = !!opts.replyCopies;
  // The transcript already has this run's turns (it's written as the agent works).
  const written = !!run && turns.some((t) => t.at && Date.parse(t.at) >= run.startedAt);
  const lastPlan = turns.findLastIndex((t) => t.role === "todos");
  const title = s?.title ?? s?.name ?? `Session ${sessionId.slice(0, 8)}`;
  const status = running
    ? Pill({ tone: "ok", children: "working here" })
    : s?.live
      ? Pill({ tone: s.status === "busy" ? "ok" : "warn", children: s.status === "busy" ? "working in terminal" : s.status === "waiting" ? `waiting${s.waitingFor ? `: ${s.waitingFor}` : ""}` : "idle in terminal" })
      : Pill({ children: "ended" });
  const mode = run?.mode ?? "default";
  // The session's own harness decides what the chatbox offers (#237).
  const h: HarnessId = run?.harness ?? ((HARNESSES as readonly string[]).includes(s?.harness ?? "") ? (s!.harness as HarnessId) : "claude");
  const copyTick = optionsOf(h).fork && !inTerminal ? html`<div class="field"><label class="check" title="A new session with this one's history; this one stays as it is"><input type="checkbox" name="copy" value="on"> Reply in a copy</label></div>` : "";
  // One box: while the agent works, what I write waits for the turn to end (as in the terminal).
  const denied = !!run?.events.some((e) => e.t === "denied");
  // Copilot CLI's sessions are read here; turns in it don't start from Dovre yet.
  const readOnly = s?.harness === "copilot" && !run;
  // Hosted with the Mac offline: nothing to send to (the notice above says so).
  const reply = opts.mac?.online === false
    ? ""
    : run?.sandbox
    ? running
      ? html`<form method="post" action="/agents/s/${sessionId}/stop" class="inline"><button type="submit" class="danger sm" title="Stop the sandbox run (.)" data-hotkey=".">Stop</button></form>${Notice({ children: "A sandbox run takes one prompt, so there's no replying. When it ends, its commits come home as a branch you can open a draft PR from." })}`
      : sandboxPanel(run)
    : readOnly
    ? Notice({ children: html`Copilot CLI sessions are read here, not replied to yet. To carry on in a terminal: <code data-copy="${resumeCommand(s!)}">${resumeCommand(s!)}</code>` })
    : html`${running ? html`<form method="post" action="/agents/s/${sessionId}/stop" id="stop-form" hidden></form>` : ""}${
      inTerminal ? Notice({ tone: "warn", children: html`<strong>Open in a terminal.</strong> What you send here starts a copy of this session. The copy doesn't see what the terminal does next, and the terminal never sees the copy.` }) : ""
    }<form method="post" action="/agents/s/${sessionId}/reply" class="chatbox">
<div class="chatbox-in"><textarea name="prompt" rows="1" required aria-label="${running ? "Message for after this turn" : "Reply"}" placeholder="${running ? "Working… write now, it goes when this turn ends" : inTerminal ? "Reply in a copy…" : "Reply…"}" data-enter-send spellcheck="false"></textarea>${
    running ? html`<button type="submit" form="stop-form" class="danger sm" title="Stop this turn (.)" data-hotkey=".">Stop</button>` : ""
  }<button type="submit" class="primary send" data-busy="…" title="${running ? "Queue (Enter)" : "Send (Enter)"}" aria-label="${running ? "Queue" : inTerminal ? "Send to a copy" : "Send"}">${icon("arrow")}</button></div>
<div class="chatbox-opts"><details class="chat-opts"><summary>${modeShort(mode, h)} · ${run?.model || "default model"}${run?.effort ? ` · ${run.effort} effort` : ""}</summary><div class="fields">${turnFields(h, { mode: run?.mode, model: run?.model, effort: run?.effort })}${copyTick}</div></details><span>Enter ${running ? "queues" : "sends"} · Shift+Enter new line · \`\`\` for code</span></div>
</form>`;
  const waiting = (opts.queued ?? []).map(
    (q) =>
      html`<li class="turn-row user queued"><div class="bubble">${markdown(trunc(q.text, 8000), { headingOffset: 3 })}</div><div class="who">${running ? "Queued: goes when this turn ends" : denied ? "Queued: goes with your answer" : "Queued: goes with your next message"} · <form method="post" action="/agents/s/${sessionId}/queue/${q.id}/remove" class="inline"><button type="submit" class="link">Remove</button></form></div></li>`,
  );
  const body = html`${PageHeader({
    title,
    crumbs: [{ href: "/agents", label: "Agents" }],
    // Each part keeps the dot after it, so a wrapped line never starts with "·".
    sub: html`${harnessTag(s?.harness ?? run?.harness, s?.model ?? run?.model)} ${[s?.repo ?? run?.repo, s?.branch, run?.sandbox ? html`<span class="t3">sandbox</span>` : "", status, s?.cost ? html`<span class="t3">$${s.cost.toFixed(2)} so far</span>` : ""]
      .filter(Boolean)
      .map((part, i, all) => html`<span class="nowrap">${part}${i < all.length - 1 ? " ·" : ""}</span> `)}`,
    actions: html`${opts.diff ? html`<a class="btn ghost" href="${opts.diff}" title="What's changed in its checkout, committed or not">Diff</a>` : ""}${opts.discardable && !run?.sandbox ? html`<form method="post" action="/agents/s/${sessionId}/discard"><button type="submit" class="ghost" title="Off Dovre's lists; the transcript stays, and replying brings it back">Clear away</button></form>` : ""}<a class="btn ghost" href="/agents/new">New session</a>`,
  })}
${opts.flash ? Notice({ tone: "bad", children: opts.flash }) : ""}
${macNotice(opts.mac)}
${opts.pair ? Notice({ children: html`Started side by side with another agent on the same prompt: <a href="/agents/pair/${opts.pair}">compare them</a>.` }) : ""}
${opts.copyOf ? Notice({ children: html`A copy of <a href="/agents/s/${opts.copyOf}">a session open in a terminal</a>. They don't see each other: what's said here stays here.` }) : ""}
${opts.copies?.length ? Notice({ children: html`Copies made from here: ${opts.copies.map((c, i) => html`${i ? ", " : ""}${c.sid ? html`<a href="/agents/s/${c.sid}">${c.status === "running" ? "working" : "copy"}</a>` : html`<a href="/agents/r/${c.run}">starting</a>`} · ${Ago(c.startedAt)}`)}. The terminal doesn't see them.` }) : ""}
${s?.summary ? html`<p class="ai"><span class="spark">Recap</span>${s.summary}</p>` : ""}
<div data-live id="chat">
${Panel({
  flush: true,
  children: turns.length || run ? html`<ol class="chat" data-follow>${turns.map((t, i) => html`${linesAt(i)}${turnView(t, { sid: sessionId, answerable: i === turns.length - 1 && !running, mode: run?.mode, model: run?.model, effort: run?.effort, inTerminal: !!inTerminal, currentPlan: i === lastPlan }, turns[i - 1])}`)}${linesAt(turns.length)}${run ? liveRun(run, sessionId, { askShown: turns.some((t) => t.role === "ask"), turnCost: opts.turnCost, written, diff: opts.diff }) : ""}${waiting}</ol>` : Empty({ title: "Nothing said yet" }),
})}
</div>
<div data-live id="reply">${reply}</div>`;
  // This session's own ask is on the page already; the bar keeps the others.
  return { title: `${title} · Agents`, current: "/agents", body, head: html`<meta name="u-topics" content="snapshot run:${sessionId}${run && run.sessionId !== sessionId ? ` run:${run.id}` : ""}">` };
}

/** The sandbox option: a fresh clone in a container, where Claude Code runs without asking. */
function sandboxField(st: { ok: boolean; why?: string }, ticked: boolean) {
  return html`<div class="field"><label class="check"><input type="checkbox" name="sandbox" value="on"${ticked && st.ok ? html` checked` : ""}${st.ok ? "" : html` disabled`}> Run in a sandbox</label><span class="hint">${
    st.ok
      ? "Claude Code, in a fresh clone of the checkout inside a container: it runs anything without asking, and reaches nothing else on this machine. One prompt; when it ends, its commits come home as a branch you can open a draft PR from."
      : st.why
  }</span></div>`;
}

/** What the quick picks show for the checkout picked (#243): or why there are none. */
export type PicksView = { dir: string; repo?: string; issues: IssuePick[]; needs: Need[]; /** Auto runs are on for the repo: an issue can go to them. */ autoOn: boolean; error?: string };

const pickHref = (dir: string, q: Record<string, string>) => safeUrl(`/agents/new?${new URLSearchParams({ repo: dir, ...q })}`);

/** Quick picks: the checkout's open issues and Today's needs about its repo, each filling the prompt above. */
function picksPanel(p: PicksView) {
  if (!p.repo) return "";
  const issue = (i: IssuePick) =>
    Item({
      title: html`<a href="${pickHref(p.dir, { issue: String(i.number) })}" title="Fill the prompt with this issue"><strong>#${i.number}</strong> ${i.title}</a>${i.auto ? html` ${Pill({ children: AUTO_LABEL })}` : ""}`,
      trail:
        p.autoOn && !i.auto
          ? Confirm({ kind: "auto.label", action: "/agents/auto/label", fields: { repo: i.repo, number: String(i.number), dir: p.dir }, label: "Run in sandbox", question: html`Label ${i.repo}#${i.number} <code>${AUTO_LABEL}</code>? The next auto pass works on it alone, in a sandbox, within the limits, and ends in a draft PR.` })
          : html`<a class="t3" href="${safeUrl(i.url)}">On the forge</a>`,
    });
  const need = (n: Need) => Item({ title: html`<a href="${pickHref(p.dir, { prompt: needPrompt(n) })}" title="Fill the prompt with this">${n.title}</a>`, line: n.line ?? "" });
  const none = !p.issues.length && !p.needs.length;
  return Panel({
    title: "Start from",
    meta: p.repo,
    flush: !none && !p.error,
    children: html`${p.error ? Notice({ tone: "warn", children: p.error }) : ""}${p.needs.length ? List(p.needs.map(need)) : ""}${p.issues.length ? List(p.issues.map(issue)) : ""}${
      none && !p.error ? html`<p class="t2">No open issues in ${p.repo}, and nothing on Today about it.</p>` : ""
    }`,
  });
}

export function newAgentPage(opts: { repos: string[]; repo?: string; prompt?: string; error?: string; harnesses?: HarnessId[]; workDir?: string; /** What packs put under "Runs in" for a checkout (the "agents.new" slot: a catalog pack's components). */ fields?: (repo: string) => Child[]; /** Hosted: the machines' agents, online or not. */ mac?: MacStatus; /** Hosted, with several online: the machines to pick from (H7). */ machines?: { id: string; name: string }[]; machine?: string; /** Sandbox runs (src/agents/sandbox.ts): offered when set, ticked off with the reason when they can't start. */ sandbox?: { ok: boolean; why?: string }; sandboxed?: boolean; /** Quick picks for the checkout picked (#243). */ picks?: PicksView; /** A note above the form (an issue handed to auto runs). */ note?: string; /** The mode picked to start with (Investigate: plan). */ mode?: string }): PageOpts {
  const harnesses = opts.harnesses ?? (["claude"] as HarnessId[]);
  // Hosted with the Mac offline: no form, nothing would take it.
  if (opts.mac?.online === false)
    return {
      title: "New agent · Dovre",
      current: "/agents",
      body: html`${PageHeader({ title: "New agent session", crumbs: [{ href: "/agents", label: "Agents" }] })}${macNotice(opts.mac)}`,
    };
  if (!harnesses.length)
    return {
      title: "New agent · Dovre",
      current: "/agents",
      body: html`${PageHeader({ title: "New agent session", crumbs: [{ href: "/agents", label: "Agents" }] })}${Notice({
        tone: "warn",
        children: opts.mac
          ? html`${opts.mac.name ?? "Your Mac"} is online, but its bridge found no agent CLI. Install one there (${HARNESSES.map((h, i) => html`${i ? ", " : ""}<strong>${HARNESS_LABEL[h]}</strong>`)}), then restart the bridge.`
          : html`No agent CLI found on this machine. Install one of ${HARNESSES.map((h, i) => html`${i ? (i === HARNESSES.length - 1 ? " or " : ", ") : ""}<strong>${HARNESS_LABEL[h]}</strong>`)}, or point ${HARNESSES.map((h, i) => html`${i ? " / " : ""}<code>${h.toUpperCase()}_BIN</code>`)} in <code>.dev.vars</code> at one, then restart Dovre. Settings → Setup shows what was found.`,
      })}`,
    };
  const repo = opts.repo && opts.repos.includes(opts.repo) ? opts.repo : WORK;
  const componentChips = repo !== WORK && opts.fields ? opts.fields(repo) : "";
  const body = html`${PageHeader({ title: "New agent session", crumbs: [{ href: "/agents", label: "Agents" }], sub: html`Starts ${harnesses.map((h) => HARNESS_LABEL[h]).join(" or ")} headless, in a repo or in Dovre's own folder. You talk to it here; it asks before it acts, as you choose below.` })}
${opts.error ? Notice({ tone: "bad", children: opts.error }) : ""}${opts.note ? Notice({ tone: "ok", children: opts.note }) : ""}
${Panel({
  children: html`<form method="post" action="/agents/new" data-new-agent>
${opts.machines && opts.machines.length > 1 ? html`<label class="field"><span class="label">On</span><select name="machine" required>${opts.machines.map((m) => html`<option value="${m.id}"${m.id === opts.machine ? html` selected` : ""}>${m.name}</option>`)}</select><span class="hint">The machine it runs on: the checkout must be there.</span></label>` : ""}
<label class="field"><span class="label">Runs in</span><select name="repo" required data-requery><option value="${WORK}"${repo === WORK ? html` selected` : ""}>${WORK_LABEL}</option><optgroup label="Checkouts">${opts.repos.map((r) => html`<option value="${r}"${r === repo ? html` selected` : ""}>${r}</option>`)}</optgroup></select><span class="hint">Dovre's own folder${opts.workDir ? html` (<code>${opts.workDir}</code>)` : ""} is for work that isn't in one repo, and keeps it out of your checkouts. Or a git checkout in your code folder, worktrees included.</span></label>
${componentChips}
<label class="field"><span class="label">What should it do?</span><textarea name="prompt" rows="8" required placeholder="Skills work as usual: /some-skill …, or say what to do">${opts.prompt ?? ""}</textarea></label>
${opts.sandbox ? sandboxField(opts.sandbox, !!opts.sandboxed) : ""}
${harnesses.length > 1 && repo !== WORK ? html`<label class="field"><span class="label">Side by side with</span><select name="also"><option value="">No other agent</option>${harnesses.map((h) => html`<option value="${h}">${HARNESS_LABEL[h]}</option>`)}</select><span class="hint">The same prompt to a second agent: each works in a new worktree beside the checkout, on its own branch, and you compare them on one page. The second takes its default model.</span></label>` : ""}
<div class="fields"><label class="field"><span class="label">Agent</span><select name="harness"${harnesses.length > 1 ? html` data-harness-pick` : ""}>${harnesses.map((h) => html`<option value="${h}">${HARNESS_LABEL[h]}</option>`)}</select></label>${harnessFields(harnesses, opts.mode)}<div class="field"><button type="submit" class="primary" data-busy="Starting">Start</button></div></div>
${harnesses.includes("omp") ? html`<p class="hint t3">omp's own setting may approve everything; sessions started here always ask first, in the mode you pick.</p>` : ""}
</form>`,
})}
${opts.picks && repo !== WORK ? picksPanel(opts.picks) : ""}`;
  return { title: "New agent · Dovre", current: "/agents", body };
}

/** A run or session link that leads nowhere: kept a week, then swept; or on a machine that's gone. */
export function goneAgentPage(): PageOpts {
  return {
    title: "Not here any more",
    current: "/agents",
    body: html`${PageHeader({ title: "Not here any more", crumbs: [{ href: "/agents", label: "Agents" }] })}
${Empty({ title: "That run isn't here any more", children: html`<p class="t2">A run's record is kept for a week after it ends, then swept away. One on a machine that's gone goes with it.</p><p><a class="btn" href="/agents">Agents</a></p>` })}`,
  };
}

/** One side of a pair (#242): its run (with what it said, when the machine answered), and its pages. */
type PairSide = { run: Run; said?: string; diff?: string };

const RUN_STATE: Record<Run["status"], { label: string; tone?: "ok" | "bad" }> = { running: { label: "working" }, done: { label: "done", tone: "ok" }, failed: { label: "failed", tone: "bad" }, stopped: { label: "stopped" } };

/** The same prompt on two harnesses, side by side (#242): what each said last, its cost and time, and what it changed in its worktree. */
export function pairPage(id: string, sides: PairSide[], opts: { mac?: MacStatus } = {}): PageOpts {
  const first = sides[0]!.run;
  const col = ({ run, said, diff }: PairSide) => {
    const st = RUN_STATE[run.status];
    const href = run.sessionId ? `/agents/s/${run.sessionId}` : `/agents/r/${run.id}`;
    const time = (run.endedAt ?? Date.now()) - run.startedAt;
    const d = run.diff;
    const changed = d ? (d.files ? html`${d.files} ${d.files === 1 ? "file" : "files"} <span class="add">+${d.add}</span> <span class="del">−${d.del}</span>` : "no changes") : run.status === "running" ? "" : "—";
    return Panel({
      title: html`${harnessTag(run.harness, run.model)}`,
      meta: Pill({ tone: st.tone, children: st.label }),
      children: html`<p class="pair-stats t2">${run.cost ? `$${run.cost.toFixed(3)} · ` : ""}${duration(time)}${changed ? html` · ${changed}` : ""}</p><p class="t3"><code>${run.repo}</code></p>${
        said ? html`<div class="pair-said">${markdown(trunc(said, 8000), { headingOffset: 3 })}</div>` : html`<p class="t3">${run.status === "running" ? "Working…" : "Nothing said."}</p>`
      }`,
      foot: html`<a class="btn" href="${href}">Open the session</a>${diff ? html` <a class="btn ghost" href="${diff}">Diff</a>` : ""}`,
    });
  };
  const body = html`${PageHeader({ title: "Side by side", crumbs: [{ href: "/agents", label: "Agents" }], sub: html`The same prompt on ${sides.map((s, i) => html`${i ? " and " : ""}${HARNESS_NAME[s.run.harness]}`)}, each in a worktree of its own.` })}
${macNotice(opts.mac)}
<p class="pair-prompt t2">${trunc(first.prompt.split("\n")[0]!, 240)}</p>
<div data-live id="pair">${Grid2(sides.map(col))}</div>`;
  return { title: "Side by side · Agents", current: "/agents", body, head: html`<meta name="u-topics" content="snapshot agents ${sides.map((s) => `run:${s.run.id}${s.run.sessionId ? ` run:${s.run.sessionId}` : ""}`).join(" ")}">` };
}

/**
 * Watch (the workbench): the runs going now, side by side, each with what it said last, a reply box and Stop,
 * filled in over the hub as they work. A run waiting for my OK on a tool says so first.
 */
export type WatchSide = PairSide & { waiting?: boolean };
const firstLine = (s: string, n: number) => trunc(s.split("\n")[0]!, n);
export function watchPage(sides: WatchSide[], opts: { mac?: MacStatus } = {}): PageOpts {
  const col = ({ run, said, diff, waiting }: WatchSide) => {
    const st = RUN_STATE[run.status];
    const href = run.sessionId ? `/agents/s/${run.sessionId}` : `/agents/r/${run.id}`;
    const time = (run.endedAt ?? Date.now()) - run.startedAt;
    const reply = run.sessionId
      ? html`<form method="post" action="/agents/s/${run.sessionId}/reply" class="watch-reply"><input type="hidden" name="back" value="1"><textarea name="prompt" rows="2" required aria-label="Reply to this agent" placeholder="Reply…" data-cmd="Reply to: ${firstLine(run.prompt, 60)}"></textarea><button type="submit" class="primary sm" data-busy="Sending">Send</button></form>`
      : "";
    const stop = run.status === "running" ? html`<form method="post" action="/agents/r/${run.id}/stop" class="post"><button type="submit" class="sm danger" data-busy="Stopping" data-cmd="Stop: ${firstLine(run.prompt, 60)}">Stop</button></form>` : "";
    return html`<section class="${`watch-col${waiting ? " is-waiting" : ""}`}" aria-label="${firstLine(run.prompt, 80)}">
<header class="watch-h"><div class="watch-top">${harnessTag(run.harness, run.model)}${waiting ? Pill({ tone: "warn", children: "needs your OK" }) : Pill({ tone: st.tone, children: st.label })}</div>
<h2><a href="${href}">${firstLine(run.prompt, 140)}</a></h2>
<p class="t3">${run.repo} · ${duration(time)}${run.cost ? ` · $${run.cost.toFixed(2)}` : ""}</p></header>
<div class="watch-said">${said ? markdown(trunc(said, 6000), { headingOffset: 3 }) : html`<p class="t3">${run.status === "running" ? "Working…" : "Nothing said."}</p>`}</div>
<footer class="watch-f">${reply}<div class="buttons"><a class="btn sm" href="${href}" data-cmd="Open: ${firstLine(run.prompt, 60)}">Open</a>${diff ? html`<a class="btn sm ghost" href="${diff}">Diff</a>` : ""}${stop}</div></footer>
</section>`;
  };
  const working = sides.filter((s) => s.run.status === "running").length;
  const body = html`${PageHeader({ title: "Watch", crumbs: [{ href: "/agents", label: "Agents" }], sub: sides.length ? `${working} working · ${sides.filter((s) => s.waiting).length} need your OK` : "Nothing working now", actions: html`<a class="btn primary" href="/agents/new">New session</a>` })}
${macNotice(opts.mac)}
<div data-live id="watch">${sides.length ? html`<div class="watch-grid">${sides.map(col)}</div>` : Empty({ title: "No agent is working", children: html`<p class="t2">Start one from a task on <a href="/tasks/flow">Flow</a>, or <a href="/agents/new">a new session</a>.</p>` })}</div>`;
  return { title: "Watch · Agents", current: "/agents", body, head: html`<meta name="u-topics" content="snapshot agents ${sides.map((s) => `run:${s.run.id}${s.run.sessionId ? ` run:${s.run.sessionId}` : ""}`).join(" ")}">` };
}
