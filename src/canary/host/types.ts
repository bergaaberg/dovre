import type { Logged } from "../../actions/deploys.ts";
import type { Hub } from "../../live.ts";
import type { Deploy, Ghe } from "../../sources/ghe.ts";
import type { AgentHarness, AgentSessionRecord, RexChoice } from "../agents.ts";
import type { AppsReader } from "../launchpad.ts";
import type { AppShown } from "../pack-app.ts";
import type { Pack, Workspace } from "../pack.ts";
import type { PackRuntime } from "../pack-runtime.ts";
import type { CommandEngine } from "../resolve.ts";
import type { Plugin } from "../plugin.ts";
import type { SourceStatus, WorkspaceScope } from "../snapshot.ts";
import type { TasksData, TasksEngine } from "../tasks.ts";

export type TasksPayload = Pick<TasksData, "tasks" | "runs"> & Partial<TasksData> & {
  blockedIds?: ReadonlySet<number>;
};

export type CheckoutTarget = {
  repo: string;
  cwd: string;
  label?: string;
};

export type WorkspaceHostOptions = {
  /** Portfolio repos (2C) projected across GitHub, Deploys, and Agents. */
  repos: readonly string[];
  /** Starts without any repo, and then without Commits. Refused otherwise. */
  allowNoRepos?: boolean;
  owners: string;
  /** Optional local checkouts selectable as the active working repo. */
  checkouts?: readonly CheckoutTarget[];
  activeRepo?: string;
  loadGit?: (checkout: CheckoutTarget) => Promise<string>;
  loadCommits?: (repo: string) => Promise<string>;
  loadCommitDiff?: (repo: string, sha: string) => Promise<string | undefined>;
  refreshActionEnabled?: boolean;
  github?: Pick<Ghe, "rest">;
  viewerLogin?: string;
  viewer?: string;
  loadDeploys?: (repos: readonly string[]) => Promise<Deploy[]>;
  loadDeployLog?: () => Promise<Logged[]>;
  approveDeploys?: boolean;
  loadTasks?: () => Promise<TasksPayload>;
  loadSessions?: () => Promise<AgentSessionRecord[]>;
  extraPacks?: () => readonly Pack[];
  /** What `tagFor` calls the attention items someone muted: they stay on their pack's page and leave Now. */
  muted?: () => ReadonlySet<string>;
  /** The apps Launchpad shows; without it there's no Launchpad. */
  apps?: AppsReader;
  rexAgents?: readonly AgentHarness[];
  rexControlEnabled?: boolean;
  /** The Rex session agents run in, where it's chosen on the Agents page. `fresh` asks Rex, when the page is opened. */
  rexSession?: { shown(): RexChoice; fresh(): Promise<RexChoice> };
  timeZone?: string;
  refreshMs?: number;
  /** False on a Worker: see `createSnapshotStore`. */
  shareReads?: boolean;
  label?: string;
  hub?: Hub;
  now?: () => number;
  /** Optional Rust/Wasm engine for deterministic projection ranking. */
  engine?: CommandEngine;
  /** Optional standalone `tasks.wasm` attachment engine. */
  tasksEngine?: TasksEngine;
  /** The page Tasks draws itself. Local only. */
  tasksApp?: AppShown;
  /** Optional unified Plugins contributing packs/surfaces. */
  plugins?: readonly Plugin[];
  /** Packs from outside core (`contract.ts`). */
  packs?: PackRuntime;
};

export type WorkspaceHost = {
  scope(): WorkspaceScope;
  checkouts(): readonly CheckoutTarget[];
  activeCheckout(): CheckoutTarget | undefined;
  selectCheckout(repo: string): Promise<boolean>;
  current(): Workspace;
  forViewer(viewer?: string): Workspace;
  statuses(): Record<string, SourceStatus>;
  refresh(id?: string): Promise<void>;
  start(): void;
  stop(): void;
  hub: Hub;
};
