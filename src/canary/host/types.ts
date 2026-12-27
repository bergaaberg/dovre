import type { Logged } from "../../actions/deploys.ts";
import type { Hub } from "../../live.ts";
import type { Deploy, Ghe } from "../../sources/ghe.ts";
import type { AgentHarness, AgentSessionRecord } from "../agents.ts";
import type { Workspace } from "../pack.ts";
import type { SourceStatus, WorkspaceScope } from "../snapshot.ts";

export type CheckoutTarget = {
  repo: string;
  cwd: string;
  label?: string;
};

export type CanaryHostOptions = {
  /** Portfolio repos (2C) projected across GitHub, Deploys, and Agents. */
  repos: readonly string[];
  owners: string;
  /** Optional local checkouts selectable as the active working repo. */
  checkouts?: readonly CheckoutTarget[];
  activeRepo?: string;
  loadGit?: (checkout: CheckoutTarget) => Promise<string>;
  github?: Pick<Ghe, "rest">;
  viewerLogin?: string;
  loadDeploys?: (repos: readonly string[]) => Promise<Deploy[]>;
  loadDeployLog?: () => Promise<Logged[]>;
  approveDeploys?: boolean;
  loadSessions?: () => Promise<AgentSessionRecord[]>;
  rexAgents?: readonly AgentHarness[];
  rexControlEnabled?: boolean;
  timeZone?: string;
  refreshMs?: number;
  label?: string;
  hub?: Hub;
  now?: () => number;
};

export type CanaryHost = {
  scope(): WorkspaceScope;
  checkouts(): readonly CheckoutTarget[];
  activeCheckout(): CheckoutTarget | undefined;
  selectCheckout(repo: string): Promise<boolean>;
  current(): Workspace;
  statuses(): Record<string, SourceStatus>;
  refresh(id?: string): Promise<void>;
  start(): void;
  stop(): void;
  hub: Hub;
};
