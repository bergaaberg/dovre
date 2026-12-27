/**
 * From signup to a publication that is out and used, and where accounts stop (`Ops.vekst`).
 * Skribb's answer as its `Ops` entrypoint sends it. Optional fields are missing from an older Skribb.
 */
import type { Area } from "./area.ts";

export type FunnelCounts = {
  signups: number;
  withPublication: number;
  withProduct?: number;
  domainOnly?: number;
  live: number;
  reached: number;
  trial: number;
  paying: number;
  activeNow: number;
  medianDaysToFirstPost: number | null;
  medianDaysToFirstActivation?: number | null;
};

export type FirstWeekCount = {
  accounts: number;
  firstUse: number;
  firstUseUnknown: number;
  returned: number;
  returnUnknown: number;
  published: number;
};

export type FirstWeek = {
  from: number;
  until: number;
  total: FirstWeekCount;
  products: Record<string, FirstWeekCount>;
  preStripe?: { viewed: number; unknown: number };
};

export type FirstAudienceCount = {
  accounts: number;
  withPublication: number;
  published: number;
  secondPost: number;
  confirmed: number;
  publishedAndConfirmed: number;
  stillActive: number;
  unsubscribed: number;
  imported: number;
};

export type FirstAudience = {
  from: number;
  until: number;
  history: string;
  total: FirstAudienceCount;
  products: Record<string, FirstAudienceCount>;
};

export type SignupStages = {
  created: number;
  finished: number;
  agreement: number;
  passkey: number;
  published: number;
  paying: number;
};

export type SignupGroup = SignupStages & { key: string };

export type SignupSplit = {
  since: string;
  total: SignupStages;
  product: SignupGroup[];
  source: SignupGroup[];
  planWish: SignupGroup[];
  ticks: SignupGroup[];
  domainWish: SignupGroup[];
};

export type SignupJourneyRow = {
  method: string;
  step: string;
  reason: string;
  lookup: string;
  intent: string;
  entry: string;
  product: string;
  account: string;
  events: number;
};

export type SignupJourneyWeek = {
  from: string;
  until: string;
  counts: SignupJourneyRow[];
};

export type Funnel = {
  headline: { newThisWeek: number; newWeekBefore: number; recentSignups: number; recentLive: number; activeCreators: number; trials: number; trialsPaying: number };
  recent: FunnelCounts;
  cohorts: (FunnelCounts & { weekStart: number; week: number })[];
  excluded: { house: number; granted: number };
  /** The last 28 days' accounts by what they said at signup (OT-05). Absent from an older Skribb. */
  onboarding?: Onboarding;
  /** Real first-week usage and day 1–7 return rate by product. Absent from an older Skribb. */
  firstWeek?: FirstWeek;
  /** First-week publishing and subscriber traction by product. Absent from an older Skribb. */
  firstAudience?: FirstAudience;
};

export type OnboardingCounts = { signups: number; agreed: number; finished: number; live: number; paying: number; passkey: number };

/** One group of accounts; `key` "" is none (no publication, no wish, nothing ticked). */
export type OnboardingSplit = OnboardingCounts & { key: string };

export type Onboarding = { all: OnboardingCounts; product: OnboardingSplit[]; source: OnboardingSplit[]; package: OnboardingSplit[]; ticks: OnboardingSplit[] };

/** The front page's first question, before either wizard (OT-06; Skribb's start-question.ts). */
export type StartQuestion = {
  /** Visits to the question; `back` came back from a wizard. */
  opened: number;
  back: number;
  /** «Videre», by the answer it went on with. */
  picked: Record<string, number>;
  /** Closed on the question, by the answer picked first ("" = none). */
  left: Record<string, number>;
  /** The «også behov for» ticks, by product: of those who went on, and of those who closed. */
  also: { videre: Record<string, number>; lukket: Record<string, number> };
};

export type Wizard = {
  door: string;
  opened: number;
  resumed: number;
  firm: number;
  done: number;
  kept: number;
  dropped: number;
  models: { model: string; count: number }[];
  places: { place: string; count: number }[];
  /** What came of Blekk's «Om oss» page: written, removed or failed, with a count each. */
  about: { outcome: string; count: number }[];
  /** Openings that reached each question, in the order they're asked (OT-05). Absent from an older Skribb. */
  questions?: { question: string; count: number }[];
  /** Signups the form turned back, by error code, most first (OT-02). Absent from an older Skribb. */
  refused?: { error: string; count: number }[];
};

export type Sources = {
  total: number;
  kinds: { kind: string; label: string; count: number }[];
  pages: { source: string | null; kindLabel: string; label: string; count: number }[];
};

export type Vekst = {
  at: string;
  configured: boolean;
  funnel: Area<Funnel>;
  activity: { day: string; active1d: number; active7d: number; active28d: number }[];
  wizard: Area<Wizard[]> | null;
  /** Absent from an older Skribb; null without Analytics Engine. */
  start?: Area<StartQuestion> | null;
  sources: Area<Sources>;
  /** 28-day signups split by product, source, plan wish, ticks, and domain wish. Absent from an older Skribb. */
  signups?: Area<SignupSplit>;
  /** 2-week entry path (wizard vs direct, creator vs reader). Absent from an older Skribb; null without Analytics Engine. */
  journey?: Area<SignupJourneyWeek[]> | null;
};
