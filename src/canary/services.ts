/**
 * What the host does for packs from outside core (`contract.ts`), so none of them runs a program,
 * holds a token or knows a path. Reads only so far: each answer is narrowed to what's typed here.
 */
import { owns } from "../owners.ts";
import type { Ghe } from "../sources/ghe.ts";

export type ForgeIssue = {
  repo: string;
  number: number;
  title: string;
  url: string;
  open: boolean;
  labels: string[];
  assignees: string[];
  /** Milliseconds, or 0 when the host didn't say. */
  updatedAt: number;
};

/** The code host, for repos of the owners this Dovre follows and no others. */
export type ForgeService = {
  readonly host: string;
  /** Who this Dovre is signed in as there. */
  me(): Promise<string>;
  /** Open issues, the last updated first. 100 at most. */
  issues(repo: string): Promise<ForgeIssue[]>;
  issue(repo: string, number: number): Promise<ForgeIssue & { body: string }>;
};

/** A repo that's checked out on this machine. Where it is stays with the host. */
export type Checkout = { repo: string; label: string };
export type CheckoutsService = { list(): Promise<Checkout[]> };

/** On every pack's `ctx`. Reading one this Dovre doesn't have throws, so the source or action says so. */
export type HostServices = {
  readonly forge: ForgeService;
  readonly checkouts: CheckoutsService;
};

const REPO_RE = /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i;

export function createForgeService(opts: { github: Pick<Ghe, "rest">; host: string; owners: string }): ForgeService {
  const repoOf = (repo: string) => {
    const [owner, name] = repo.split("/");
    if (!REPO_RE.test(repo) || name === "." || name === ".." || !owns(opts.owners, owner)) {
      throw new Error("That repo isn't one this Dovre follows.");
    }
    return repo.toLowerCase();
  };
  const names = (list: unknown, key: "name" | "login") =>
    Array.isArray(list) ? list.flatMap((x) => (typeof x?.[key] === "string" ? [x[key] as string] : [])) : [];
  /** Undefined for a pull request, which GitHub lists among the issues, and for anything odd. */
  const read = (repo: string, raw: unknown): (ForgeIssue & { body: string }) | undefined => {
    const r = raw as Record<string, unknown> | null;
    if (!r || typeof r !== "object" || r.pull_request || !Number.isSafeInteger(r.number) || typeof r.title !== "string") return undefined;
    return {
      repo,
      number: r.number as number,
      title: r.title,
      url: `https://${opts.host}/${repo}/issues/${r.number}`,
      open: r.state === "open",
      labels: names(r.labels, "name"),
      assignees: names(r.assignees, "login"),
      updatedAt: Date.parse(String(r.updated_at)) || 0,
      body: typeof r.body === "string" ? r.body : "",
    };
  };
  let me: string | undefined;
  return {
    host: opts.host,
    async me() {
      if (me) return me;
      const user = await opts.github.rest<{ login?: unknown } | null>("/user");
      if (typeof user?.login !== "string" || !user.login) throw new Error("The code host didn't say who you are.");
      return (me = user.login);
    },
    async issues(repo) {
      const clean = repoOf(repo);
      const rows = await opts.github.rest<unknown>(`/repos/${clean}/issues?state=open&sort=updated&direction=desc&per_page=100`);
      if (!Array.isArray(rows)) throw new Error("The code host's answer wasn't a list of issues.");
      return rows.flatMap((row) => {
        const issue = read(clean, row);
        if (!issue) return [];
        const { body: _body, ...rest } = issue;
        return [rest];
      });
    },
    async issue(repo, number) {
      const clean = repoOf(repo);
      if (!Number.isSafeInteger(number) || number < 1) throw new Error("That isn't an issue number.");
      const issue = read(clean, await opts.github.rest<unknown>(`/repos/${clean}/issues/${number}`));
      // A moved issue is answered from its new repo, under another number.
      if (issue?.number !== number) throw new Error("The code host has no such issue.");
      return issue;
    },
  };
}

/** Puts the services on a pack's context. One the host lacks throws when it's used, not before. */
export function serviceGetters(services: Partial<HostServices> = {}): HostServices {
  return {
    get forge() {
      if (!services.forge) throw new Error("This Dovre has no code host set up.");
      return services.forge;
    },
    get checkouts() {
      if (!services.checkouts) throw new Error("This Dovre has no checkouts to show.");
      return services.checkouts;
    },
  };
}
