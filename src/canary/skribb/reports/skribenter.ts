/**
 * Every account with its publications, the inactivity runway and the weekly spotlight (`Ops.skribenter`).
 * Skribb's answer as its `Ops` entrypoint sends it. Optional fields are missing from an older Skribb.
 */
import type { Area } from "./area.ts";

/** `posts` and `lastPostAt` are newer than the rest; archetype fields come from skribb#4316. */
export type Publication = {
  id: string;
  subdomain: string;
  title: string;
  signupSource: string | null;
  posts?: number;
  lastPostAt?: string | null;
  productIntent?: string | null;
  hasPageTree?: boolean;
  sitePages?: number;
  shopEnabled?: boolean;
  subscribers?: number;
  orders?: number;
  onboardingCompletedAt?: string | null;
  house?: boolean;
};

export type WriterDomain = { domain: string; status: string };

export type Writer = {
  id: string;
  handle: string;
  displayName: string;
  email: string;
  /** active | suspended */
  status: string;
  /** Set while a self-deletion's 30 days run; the account can still be restored. */
  deletedAt: string | null;
  purgeAfter: string | null;
  createdAt: string;
  /** The writer's last visit to the hub; null when never seen. Left out by a Skribb that doesn't send it yet. */
  lastActiveAt?: string | null;
  /** Enriched roster fields (skribb#4316). Left out by an older Skribb. */
  domains?: WriterDomain[];
  transfers?: number;
  plans?: string[];
  paying?: boolean;
  publications: Publication[];
};

/** An account the sweep has warned. `type` is Skribb's: leser (reader) or skaper (creator). */
export type RunwayRow = { type: string; email: string; startedAt: string; daysLeft: number };

export type Pick = { subdomain: string; title: string };

export type Candidate = Pick & { writerName: string; isPinned: boolean };

export type Spotlight = {
  /** The operator's pin, eligible or not: one gone dark still shows, to be cleared. */
  pinned: Pick | null;
  /** What the discovery surfaces show this week. */
  showing: Pick | null;
  candidates: Candidate[];
};

export type Skribenter = {
  at: string;
  roster: Area<Writer[]>;
  runway: Area<RunwayRow[]>;
  spotlight: Area<Spotlight>;
};
