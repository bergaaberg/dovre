/**
 * Agents, a core pack (PLAN WP-H9d): the coding agents on this machine (or, hosted, on the Mac
 * over the bridge) and the agents desk that talks to them (src/agents/desk.ts). What it adds to
 * core pages goes through hooks like any pack's: Agents and Worktrees in the menu (with how many
 * are live, and whether one waits), the agents that need me (`needs`, ringing "agent-ask"), and
 * the bar on every page when an agent started here stopped on a tool it needs my OK for (`banner`),
 * on Today its card, numbers, sentence, horizon row and feed events (today.ts), and in search its
 * pages, sessions and worktrees (finds.ts); for agents' map, the agents running and what its pages are (bino.ts).
 * Its pages: /agents (the list, a session, a new one) and /worktrees (routes.ts), on whose places
 * other packs put theirs through slots (terminal: its panel, a worktree's button, resume here).
 * It keeps this machine's sessions and worktrees itself (here.ts: read every 15 s and when Claude
 * Code's session files change), asks the gather for the PRs they link (`linked`), adds its
 * counts to the pulse (`pulse`), and rings when a turn started here ends (turns.ts).
 * Runs locally and hosted ("any"); hosted, the sessions are the Mac's over the desk (brought up to
 * date before each page, `beforePage`), and worktrees aren't there to show.
 */
import { type Spend, spendKeeper, spendStats } from "./spend.ts";
import { html } from "hono/html";
import type { Desk } from "../../../agents/desk.ts";
import { latestRuns } from "../../../agents/latest.ts";
import type { Dismissed } from "../../../agents/dismissed.ts";
import type { Run } from "../../../agents/runner.ts";
import type { Ghe } from "../../../sources/ghe.ts";
import { type AgentShare, type Pack, PACK_API, type PackContext } from "../../types.ts";
import { loadPolicy } from "../../../notify.ts";
import type { Quiet } from "../../../quiet.ts";
import { agentAsksOf } from "./asks.ts";
import { aboutAgentPage, agentsForBino } from "./bino.ts";
import { agentFinds, agentPages } from "./finds.ts";
import type { Here, Sessions } from "./here.ts";
import { agentNeeds } from "./needs.ts";
import { agentRoutes } from "./routes.ts";
import { agentBrief, agentFeed, agentGlance, agentLane, agentsCard } from "./today.ts";
import { agentActivity, turnNote, turnWatch } from "./turns.ts";
import { askBar } from "./view.ts";
import { type AutoPass, autoTick, labelForAuto, runAgain } from "../../../actions/auto.ts";
import { type AutoSettings, DEFAULT_AUTO, autoSettingsOf, loadAutoSettings, repoOn, saveAutoSettings } from "../../../agents/auto.ts";
import { issuePicks } from "./picks.ts";
import { writeClicksStore } from "../../../writes.ts";
import { alonePanel, autoNeeds, autoPanel } from "./auto.ts";
import { autoShare } from "./share.ts";
import { followFixes } from "../../../actions/autofix.ts";
import { agentsSetup, SANDBOX_KIND } from "./setup.ts";

type AgentsDeps = {
  /** This machine's desk, or hosted the Mac's over the bridge. */
  desk: Desk;
  /** Sessions I've cleared away from Dovre's lists. */
  dismissed: Dismissed;
  /** This machine's sessions and worktrees (here.ts); hosted there are none, the Mac's come over the desk. */
  here?: Here;
  /** Hears every change to a turn started here (the runner's onChange): one that ends may ring. */
  onTurn?: (listen: (r: Run) => void) => void;
  /** How long a turn runs before its end rings (Settings → Notifications); default 10 min. */
  longTurnMs?: () => number;
  /** The forge, for a sandbox run's draft PR (#206) and auto runs (#207): absent, a run's commits stay a branch on its machine. */
  github?: { ghe: Pick<Ghe, "rest" | "graphql">; owners: () => string };
  /** Locally: the repo (owner/name) a checkout's origin is, for the quick picks (#243). Hosted, a checkout named like a repo is that repo. */
  repoOf?: (dir: string) => string | undefined;
  /** Locally: agent spend from this machine's transcripts, for /stats (spend.ts). Hosted there's none. */
  spend?: Spend;
  /** Hide the Agents sidebar entry. The same pages, activity and Rex actions still serve. */
  hideNav?: boolean;
};

const NONE: Sessions = { live: [], recent: [] };

/** Where its pages are, for the packs and core pages that link here (#394). */
const AGENT_LINKS: AgentShare = {
  start: (o = {}) => {
    const q = new URLSearchParams({ ...(o.repo ? { repo: o.repo } : {}), ...(o.prompt !== undefined ? { prompt: o.prompt } : {}) }).toString();
    return q ? `/agents/new?${q}` : "/agents/new";
  },
  session: (sid) => `/agents/s/${encodeURIComponent(sid)}`,
  run: (id) => `/agents/r/${encodeURIComponent(id)}`,
};

/** The sessions the pages show: hosted the Mac's as it last said, else this machine's; without the ended ones I cleared away. */
export function sessionsOf(desk: Desk, here: Here | undefined, dismissed?: Pick<Dismissed, "has">): Sessions {
  const all = desk.view().sessions ?? here?.sessions() ?? NONE;
  return dismissed ? { live: all.live, recent: all.recent.filter((x) => !dismissed.has(x.sessionId)) } : all;
}

export function agentsPack({ desk, dismissed, here, onTurn, longTurnMs, github, repoOf, spend, hideNav }: AgentsDeps): Pack {
  let spent: ReturnType<typeof spendKeeper> | undefined;
  // Made on first use.
  const spentOf = (ctx: PackContext) => {
    if (!spend) return undefined;
    if (!spent) {
      spent = spendKeeper(spend, { onChange: () => ctx.publish(["stats"]) });
    }
    return spent;
  };
  const sessions = (cleared?: boolean) => sessionsOf(desk, here, cleared ? dismissed : undefined);
  const activity = async () => {
    const view = desk.view();
    const current = desk.activity ? await desk.activity() : here || view.here || view.runs.length
      ? { live: (view.sessions ?? here?.sessions() ?? NONE).live, runs: view.runs }
      : undefined;
    if (!current) return undefined;
    const live = current.live.filter((s) => s.status === "busy" || s.status === "waiting" || !!s.rexPane);
    const ids = new Set(live.map((s) => s.sessionId));
    const ongoing = latestRuns(current.runs).filter((r) =>
      r.status === "running" && !ids.has(r.sessionId ?? (r.forked ? undefined : r.resumed) ?? ""));
    return [
      ...live.map((s) => ({
        title: s.name || s.title || s.branch || s.repo || "Agent session",
        repo: s.repo, harness: s.harness ?? "claude", href: AGENT_LINKS.session(s.sessionId),
        state: s.status === "waiting" ? "waiting" : s.status === "busy" ? "working" : s.status === "idle" ? "idle" : "unknown",
        ...(s.rexPane ? { resume: `${AGENT_LINKS.session(s.sessionId)}/rex` } : {}),
        at: s.statusSince ?? (Date.parse(s.lastAt ?? "") || 0),
      })),
      ...ongoing.map((r) => ({
        title: r.prompt.split("\n", 1)[0]?.slice(0, 140) || r.repo || "Agent run",
        repo: r.repo, harness: r.harness,
        href: r.sessionId ? AGENT_LINKS.session(r.sessionId) : AGENT_LINKS.run(r.id),
        state: "working", at: r.startedAt,
      })),
    ];
  };
  let stop = () => {};
  // Auto runs (#207): the limits and the last pass, kept for needs and the Settings panel.
  let auto: AutoSettings = { ...DEFAULT_AUTO };
  /** Notifications' quiet hours, shown beside auto runs' choice (#272). */
  let notifyQuiet: Quiet | null = null;
  const readSettings = async (db: PackContext["db"]) => {
    auto = await loadAutoSettings(db);
    notifyQuiet = (await loadPolicy(db).catch(() => undefined))?.quiet ?? null;
  };
  let pass: AutoPass | undefined;
  const picks = github ? issuePicks({ ghe: github.ghe, owners: github.owners, repoOf }) : undefined;
  const sandboxes = agentsSetup();
  return {
    manifest: {
      api: PACK_API,
      id: "agents",
      name: "Agents",
      description: "Coding agents on this machine, or the Mac's from anywhere: start, follow, answer",
      domain: "general",
      answers: ["agents:many", "agents:some"],
      execution: "any",
      rex: true,
      paths: ["worktrees"],
      rings: [
        { kind: "agent-ask", label: "An agent needs my OK", hint: "A permission question, or a tool it was refused" },
        { kind: "agent-done", label: "A long agent turn finishes", hint: "Only turns started here, longer than Settings → Agents says" },
        { kind: "agent-auto", label: "An auto run needs me", hint: "A dovre:auto issue's draft PR waits for my OK, or its run got stuck" },
      ],
      // Auto runs' pass: following runs, and a search for newly labelled issues.
      everyMs: 2 * 60_000,
      // Sandboxes for my repos' languages, one PR a repo (#425, setup.ts).
      onboard: {
        steps: [
          { id: "repos", title: "Which languages get a sandbox?" },
          { id: "files", title: "Here's what goes in." },
          { id: "open", title: "Open the PRs?" },
        ],
      },
    },
    writes: [{ kind: SANDBOX_KIND, label: "Open a PR adding a repo's sandbox files (setup)" }, { kind: "rex", label: "Resume an agent in Rex" }],
    setup: sandboxes.setup,
    async refresh(ctx, o) {
      if (o?.asked) spentOf(ctx)?.read(true);
      if (!github) return;
      await readSettings(ctx.db);
      const before = JSON.stringify(pass ?? null);
      pass = await autoTick({ db: ctx.db, ghe: github.ghe, owners: github.owners(), desk, clicks: () => writeClicksStore(ctx.db).get(), tz: ctx.env.TZ_NAME });
      // Fix sessions Auto review started (#326): their cost, and their slots back once they end.
      await followFixes({ db: ctx.db, desk }).catch(() => {});
      if (JSON.stringify(pass) !== before) ctx.publish(["agents"]);
    },
    // Where its pages are (#394), and its auto runs for Auto review (#326): only with the forge, where they run at all.
    shares: (ctx) => ({ agent: AGENT_LINKS, activity, ...(github ? { auto: autoShare(ctx.db, desk, { owners: github.owners, ...(ctx.env.TZ_NAME ? { tz: ctx.env.TZ_NAME } : {}) }) } : {}) }),
    settings: (ctx) => (github ? autoPanel(auto, pass, ctx.env.GHE_HOST ?? "github.com", ctx.env.TZ_NAME, notifyQuiet) : ""),
    // Agent spend on /stats, where it's read (#387): read again when Stats asks and it's older than ten minutes.
    ...(spend
      ? {
          stats: (ctx: PackContext) => {
            const s = spentOf(ctx)!;
            s.read();
            return spendStats(s.days());
          },
        }
      : {}),
    init(ctx) {
      if (github) void readSettings(ctx.db).catch(() => {});
      // Locally the sessions and worktrees are read here; a read that changed them redraws the pages (and what needs me rings).
      if (here && !ctx.hosted) stop = here.start(() => ctx.publish(["snapshot"]));
      const watch = turnWatch();
      onTurn?.((r) => {
        if (!watch.ended(r)) return;
        const note = turnNote(r, longTurnMs?.() ?? 10 * 60_000);
        if (note) ctx.ring(note);
      });
    },
    dispose: () => stop(),
    pulse: () => agentActivity(sessions().live, desk.view().runs),
    linked: () => [...sessions().live, ...sessions().recent].flatMap((x) => (x.prs ?? []).map((p) => p.url)),
    ...(desk.refresh ? { beforePage: () => desk.refresh!() } : {}),
    nav: (ctx) => {
      const { live } = sessions();
      const runs = desk.view().runs;
      const count = live.length + runs.filter((r) => r.status === "running").length;
      const hot = live.some((a) => a.status !== "busy") || runs.some((r) => r.status !== "running" && r.events.some((e) => e.t === "denied"));
      return [
        ...(hideNav ? [] : [{ href: "/agents", title: "Agents", icon: "spark" as const, group: "Agents" as const, order: 10, count, hot }]),
        ...(ctx.hosted ? [] : [{ href: "/worktrees", title: "Worktrees", icon: "branch" as const, group: "Code", order: 30 }]),
      ];
    },
    needs: (ctx) => [...agentNeeds(sessions().live), ...autoNeeds(pass, ctx.env.GHE_HOST ?? "github.com", Date.now())],
    today: async (ctx) => {
      const s = await ctx.gathered();
      return s ? [{ id: "live", column: "left", order: 10, render: agentsCard(s, sessions(true), desk.view().runs, Date.now()) }] : [];
    },
    glance: (ctx) => agentGlance(sessions(true), desk.view().runs, Date.now()),
    brief: (ctx) => agentBrief(sessions().live, desk.view().runs),
    lane: (ctx) => agentLane(sessions(true), Date.now()),
    pages: (ctx) => agentPages(ctx.hosted),
    bino: (ctx) => agentsForBino(sessions().live),
    about: (ctx, path) => aboutAgentPage(path, sessions()),
    finds: (ctx) => agentFinds(sessions(true), desk.view().runs, ctx.hosted ? [] : (here?.worktrees() ?? [])),
    feed: (ctx) => agentFeed(sessions(true), desk.view().runs, Date.now()),
    routes: (app, ctx) => {
      sandboxes.routes(app, ctx);
      agentRoutes(app, ctx, { desk, dismissed, here, github, picks, autoOn: (r) => repoOn(auto, r), ...(github ? { alone: () => alonePanel(auto, pass, ctx.env.GHE_HOST ?? "github.com", Date.now()) } : {}) });
      // Quick picks → Run in sandbox (#243): the issue labelled dovre:auto, for the next pass.
      if (github)
        app.post("/agents/auto/label", async (c) => {
          const form = await c.req.parseBody();
          const dir = String(form.dir ?? "");
          const r = await labelForAuto({ db: ctx.db, ghe: github.ghe, owners: github.owners(), settings: auto, repo: form.repo, number: form.number });
          const q = new URLSearchParams({ repo: dir, ...(r.ok ? { labelled: String(Number(form.number)) } : { error: r.error }) });
          return c.redirect(`/agents/new?${q}`, 303);
        });
      // Settings → Agents: the auto runs' limits.
      if (github)
        app.post("/agents/auto", async (c) => {
          auto = autoSettingsOf(await c.req.parseBody());
          await saveAutoSettings(ctx.db, auto);
          return c.redirect("/settings/agents#auto", 303);
        });
      // "Working alone" → Run again (#209): a stuck issue labelled dovre:auto again and queued.
      if (github)
        app.post("/agents/auto/again", async (c) => {
          const key = String((await c.req.parseBody()).key ?? "");
          const r = await runAgain({ db: ctx.db, ghe: github.ghe, owners: github.owners(), key });
          // Shown on its row until the next pass; it's in the actions log too.
          if (pass) pass = { ...pass, rows: pass.rows.map((x) => (x.key !== key ? x : r.ok ? { ...x, state: "queued", why: null } : { ...x, why: `Run again didn't go: ${r.error}` })) };
          ctx.publish(["agents"]);
          return c.redirect("/agents", 303);
        });
    },
    // Not on the session's own page: it asks there itself.
    banner: (_ctx, { path }) => {
      const asks = agentAsksOf(desk.view().runs, (sid) => dismissed.has(sid)).filter((a) => path !== `/agents/s/${a.sid}`);
      return asks.length ? html`${asks.map(askBar)}` : "";
    },
  };
}
