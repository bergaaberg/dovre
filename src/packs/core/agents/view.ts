/** The agents pack's pages (the list, worktrees) and the bar asking for my OK on every page. */
import { html } from "hono/html";
import type { Snapshot } from "../../../gather.ts";
import type { Session } from "../../../sources/claude.ts";
import type { Sessions } from "../../../sources/sessions.ts";
import type { Worktree } from "../../../sources/worktrees.ts";
import { Confirm, Empty, type Html, Item, List, PageHeader, Panel, Pill } from "../../../ui/kit.ts";
import { daySpend, latestRuns, sessionCost } from "../../../agents/latest.ts";
import { inWorkDir } from "../../../agents/workdir.ts";
import type { Run } from "../../../agents/runner.ts";
import { mineByKey } from "../../../pages/parts.ts";
import { Ago, harnessTag, Link, type MacStatus, macNotice, prPills, sessionItem } from "../../../pages/parts.ts";
import type { PageOpts } from "../../types.ts";
import { NO } from "../../../agents/conversation.ts";
import type { AgentAsk } from "./asks.ts";


/** One agent's ask in the bar on every page: the call it wants, Allow (exactly those calls), No, and back where I was. */
export function askBar(a: AgentAsk): Html {
  const more = a.details.length - 1;
  const effortHidden = a.effort ? html`<input type="hidden" name="effort" value="${a.effort}">` : "";
  return html`<section class="approval" aria-label="Agent in ${a.repo} asks"><div class="approval-text"><h2>Agent in ${a.repo} wants to run</h2><p class="approval-q"><code>${a.details[0] ?? a.specs[0]}</code>${more > 0 ? html` <span class="t3">+${more} more</span>` : ""}</p><p class="t3">${a.title} · <a href="/agents/s/${a.sid}">Open</a></p></div><div class="approval-do"><form method="post" action="/agents/s/${a.sid}/allow">${a.specs.map((s) => html`<input type="hidden" name="spec" value="${s}">`)}<input type="hidden" name="mode" value="${a.mode}"><input type="hidden" name="model" value="${a.model}">${effortHidden}<input type="hidden" name="back" value="1"><button type="submit" class="primary" data-busy="Allowing" data-hotkey="A" title="Allow (A)">Allow</button></form><form method="post" action="/agents/s/${a.sid}/reply"><input type="hidden" name="prompt" value="${NO}"><input type="hidden" name="mode" value="${a.mode}"><input type="hidden" name="model" value="${a.model}">${effortHidden}<input type="hidden" name="back" value="1"><button type="submit" class="ghost">No</button></form></div></section>`;
}

/** The pair a session's first turn was started in (#242): its later turns are of it too. */
export const pairOf = (r: Run, all: Run[]): string | undefined => r.pair ?? (r.sessionId ? all.find((x) => x.sessionId === r.sessionId && x.pair)?.pair : undefined);

/** One run started here: what it was asked, how it's doing, and Stop or Clear away. */
function runItem(r: Run, all: Run[]) {
  const cost = sessionCost(r, all);
  // A session going on for days: what it cost in the last 24 hours, the whole in the tooltip (#241).
  const today = daySpend(r.sessionId, all, Date.now());
  const older = today > 0 && today < cost - 0.005;
  const href = r.sessionId ? `/agents/s/${r.sessionId}` : `/agents/r/${r.id}`;
  const pair = pairOf(r, all);
  const denied = r.events.some((e) => e.t === "denied");
  const tone = r.status === "running" ? "ok" : r.status === "failed" ? "bad" : denied ? "warn" : undefined;
  const label = r.status === "running" ? "working" : denied ? "needs your OK" : r.status;
  const act =
    r.status === "running"
      ? html`<form method="post" action="/agents/r/${r.id}/stop"><button type="submit" class="sm danger" data-busy="Stopping">Stop</button></form>`
      : html`<form method="post" action="/agents/r/${r.id}/discard"><button type="submit" class="sm ghost" title="Off Dovre's lists; the transcript stays">Clear away</button></form>`;
  return Item({
    lead: html`<span class="dot${tone ? ` ${tone}` : ""}" aria-hidden="true"></span>`,
    title: html`<a class="name" href="${href}"><strong>${r.prompt.split("\n")[0]!.slice(0, 120)}</strong></a> ${Pill({ tone, children: label })}`,
    line: html`${harnessTag(r.harness, r.model)} ${r.machine ? html`<span class="t3">${r.machine}</span> · ` : ""}${r.repo} · ${r.mode}${r.forked ? " · copy" : ""}${pair ? html` · <a href="/agents/pair/${pair}">side by side</a>` : ""}`,
    more: html`<span class="actions">${act}</span>`,
    trail: html`${Ago(r.startedAt)}${cost ? (older ? html`<span class="t3" title="$${cost.toFixed(2)} in all">$${today.toFixed(2)} today</span>` : html`<span class="t3">$${cost.toFixed(2)}</span>`) : ""}`,
    quiet: r.status !== "running" && !denied,
  });
}

/** Clears every run started here that has ended, and the ended sessions in Dovre's folder. */
function clearAll(n: number) {
  return Confirm({ kind: "agents.clear", action: "/agents/clear", label: "Clear finished", question: html`Clear away ${n} finished ${n === 1 ? "session" : "sessions"} started here, those waiting for your OK included? Their transcripts stay; replying to one brings it back.` });
}

/** Short live snippet for a run tile: partial stream, latest meaningful event, or running fallback. */
function runSnippet(r: Run): string {
  const lastLine = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean).at(-1) ?? "";
  if (r.partial.trim()) return lastLine(r.partial).slice(0, 140);
  for (let i = r.events.length - 1; i >= 0; i--) {
    const e = r.events[i]!;
    if (e.t === "denied") return `Needs OK: ${e.detail || e.tool}`.slice(0, 140);
    if (e.t === "ask") return `Question: ${e.questions[0]?.question || "Waiting for answer"}`.slice(0, 140);
    if (e.t === "tool") return `${e.name}${e.detail ? `: ${e.detail}` : ""}`.slice(0, 140);
    if (e.t === "text") {
      const line = lastLine(e.text);
      if (line) return line.slice(0, 140);
    }
    if (e.t === "error" || e.t === "result") {
      const line = lastLine(e.text);
      if (line) return line.slice(0, 140);
    }
  }
  return r.status === "running" ? "Working…" : "";
}

type TrayEntry = {
  waiting: boolean;
  tone: "ok" | "warn";
  statusLabel: string;
  harness?: Session["harness"];
  model?: string;
  at: number;
  href: string;
  title: string;
  meta: string;
  snippet: string;
  cost: number;
  action: Html;
};

/** Live run tray at the top of /agents: active runs and live terminal sessions, waiting-for-you first. */
function liveTray(runs: Run[], all: Run[], live: Session[]): Html | "" {
  const activeRuns = runs.filter((r) => r.status === "running" || r.events.some((e) => e.t === "denied" || e.t === "ask"));
  const runSids = new Set(activeRuns.map((r) => r.sessionId).filter((id): id is string => !!id));
  const liveSessions = live.filter((a) => !runSids.has(a.sessionId));
  if (!activeRuns.length && !liveSessions.length) return "";

  const entries: TrayEntry[] = [
    ...activeRuns.map((r): TrayEntry => {
      const waiting = r.events.some((e) => e.t === "denied" || e.t === "ask");
      const href = r.sessionId ? `/agents/s/${encodeURIComponent(r.sessionId)}` : `/agents/r/${encodeURIComponent(r.id)}`;
      const cost = sessionCost(r, all);
      return {
        waiting,
        tone: waiting ? "warn" : "ok",
        statusLabel: r.status === "running" ? "working" : waiting ? "needs your OK" : r.status,
        harness: r.harness,
        model: r.model,
        at: r.startedAt,
        href,
        title: (r.prompt.split("\n")[0] ?? "").slice(0, 120) || "Agent run",
        meta: [r.machine, r.repo, r.mode].filter(Boolean).join(" · "),
        snippet: runSnippet(r),
        cost,
        action:
          r.status === "running"
            ? html`<form method="post" action="/agents/r/${encodeURIComponent(r.id)}/stop"><button type="submit" class="sm danger" data-busy="Stopping">Stop</button></form>`
            : html`<a class="btn sm ghost" href="${href}">Review</a>`,
      };
    }),
    ...liveSessions.map((a): TrayEntry => {
      const waiting = a.status === "waiting" || a.status === "idle";
      const href = `/agents/s/${encodeURIComponent(a.sessionId)}`;
      const at = a.statusSince ?? (a.lastAt ? Date.parse(a.lastAt) || 0 : 0);
      const snippet = a.waitingFor ? `Waiting: ${a.waitingFor}`.slice(0, 140) : (a.summary || a.lastPrompt || "").trim().slice(0, 140);
      return {
        waiting,
        tone: waiting ? "warn" : "ok",
        statusLabel: waiting ? "waiting for you" : "working",
        harness: a.harness,
        model: a.model,
        at,
        href,
        title: (a.title || a.name || a.lastPrompt || a.sessionId).slice(0, 120),
        meta: [a.machine, a.repo, a.branch].filter(Boolean).join(" · "),
        snippet,
        cost: a.cost ?? 0,
        action: html`<a class="btn sm ghost" href="${href}">Open</a>`,
      };
    }),
  ].sort((a, b) => Number(b.waiting) - Number(a.waiting) || b.at - a.at);

  return html`<section class="run-tray" id="agents-tray" aria-label="Live runs">
<div class="run-tray-h">
<h2>Live now</h2>
<span class="meta">${entries.length}</span>
${activeRuns.length >= 2 ? html`<a class="t2 sm" href="/agents/watch">Watch side by side →</a>` : ""}
</div>
<div class="run-tray-grid">
${entries.map(
  (e) => html`<article class="tray-card${e.waiting ? " is-waiting" : ""}">
<div class="tray-top">
<span class="dot ${e.tone}" aria-hidden="true"></span>
${Pill({ tone: e.tone, children: e.statusLabel })}
${harnessTag(e.harness, e.model)}
<span class="tray-age">${e.at ? Ago(e.at) : ""}</span>
</div>
<div class="tray-title"><a class="name" href="${e.href}">${e.title}</a></div>
${e.meta ? html`<div class="tray-meta">${e.meta}</div>` : ""}
${e.snippet ? html`<p class="tray-snip">${e.snippet}</p>` : ""}
<div class="tray-foot">
<span>${e.cost ? `$${e.cost.toFixed(2)}` : ""}</span>
<span class="tray-act">${e.action}</span>
</div>
</article>`,
)}
</div>
</section>`;
}

export function agentsPage(s: Snapshot, sessions: Sessions, all: Run[] = [], o: { workDir?: string; /** Hosted: the machines' agents, online or not. */ mac?: MacStatus; /** Packs' panels after "Started here" ("agents.panel"). */ panels?: (Html | "")[]; /** Auto runs' "Working alone" (#209), after "Started here". */ alone?: Html | ""; /** Packs' ways to pick an ended session up ("session.resume"). */ resume?: (s: Session) => (Html | "")[] } = {}): PageOpts {
  const runs = latestRuns(all);
  const here = (a: { cwd?: string }) => !!o.workDir && inWorkDir(o.workDir, a.cwd);
  const ctx = { org: s.org, mine: mineByKey(s), refs: s.refs, prs: 8, resume: o.resume, here, discard: (a: { sessionId: string; cwd?: string }) => here(a) || runs.some((r) => r.sessionId === a.sessionId) };
  const waiting = sessions.live.filter((a) => a.status === "idle" || a.status === "waiting").length;
  const ended = runs.filter((r) => r.status !== "running");
  const endedSids = new Set(ended.map((r) => r.sessionId));
  const clearable = ended.length + sessions.recent.filter((a) => here(a) && !endedSids.has(a.sessionId)).length;
  const body = html`${PageHeader({ title: "Agents", sub: `${sessions.live.filter((a) => a.kind !== "headless").length} in terminals · ${waiting} waiting · ${runs.filter((r) => r.status === "running").length} working here`, actions: html`${runs.some((r) => r.status === "running") ? html`<a class="btn" href="/agents/watch">Watch them work</a>` : ""}<a class="btn primary" href="/agents/new">New session</a>` })}
${macNotice(o.mac)}
<div data-live id="agents" data-peek>
${liveTray(runs, all, sessions.live)}
${runs.length || clearable ? Panel({ title: "Started here", meta: String(runs.length), actions: clearable ? clearAll(clearable) : undefined, flush: true, children: runs.length ? List(runs.map((r) => runItem(r, all))) : Empty({ title: "Nothing working here", children: html`<p class="t2">Ended sessions from Dovre's folder are under Recent.</p>` }) }) : ""}
${o.alone ?? ""}
${o.panels ?? ""}
${Panel({ title: "Running", meta: String(sessions.live.length), flush: true, children: sessions.live.length ? List(sessions.live.map((a) => sessionItem(a, ctx))) : Empty({ title: "No agents running" }) })}
${Panel({ title: "Recent", meta: String(sessions.recent.length), flush: true, children: sessions.recent.length ? List(sessions.recent.map((a) => sessionItem(a, ctx))) : Empty({ title: "Nothing in the last 4 days" }) })}
</div>`;
  // "agents": an auto pass that changed redraws "Working alone".
  return { title: "Agents · Dovre", current: "/agents", body, head: html`<meta name="u-topics" content="snapshot agents">` };
}

export function worktreesPage(s: Snapshot, worktrees: Worktree[], actions: (name: string) => (Html | "")[] = () => []): PageOpts {
  const byBranch = new Map((s.prs.ok ? s.prs.value.mine : []).map((p) => [p.branch, p]));
  const week = 7 * 86400e3;
  const body = html`${PageHeader({ title: "Worktrees", sub: "With the open PR on each branch." })}
${Panel({
  flush: true,
  children: worktrees.length
    ? List(
        worktrees.map((w) => {
          const pr = w.branch ? byBranch.get(w.branch) : undefined;
          return Item({
            title: html`<strong>${w.name}</strong>${pr ? html` ${Link(pr.url, html`#${pr.number}`)} ${prPills(pr)}` : Pill({ children: "no open PR" })}`,
            line: html`${w.main} · ${w.branch ?? `detached at ${w.head}`}`,
            trail: html`${Ago(w.changedAt)}${actions(w.name).map((a) => (a ? html` ${a}` : ""))}`,
            quiet: !pr && Date.now() - w.changedAt > week,
          });
        }),
      )
    : Empty({ title: "No worktrees" }),
})}`;
  return { title: "Worktrees · Dovre", current: "/worktrees", body };
}
