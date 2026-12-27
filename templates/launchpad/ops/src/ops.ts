/**
 * What {{name}} tells Dovre's Launchpad. Dovre asks every minute or so while someone is looking, so keep
 * these cheap, and free of secrets and personal data.
 */
export type Tone = "ok" | "warn" | "bad" | "neutral";
export type Health = { tone: Tone; summary: string };
export type Figures = {
  /** Up to 12. */
  metrics: { label: string; value: string }[];
  /** Up to 20. Those that are `warn` or `bad` show in Now until they're gone. Keep an alert's `id` the same while it stands. */
  alerts: { id: string; tone: Tone; title: string }[];
};

/** Check something that fails when the app does, then answer `ok`. */
export async function health(): Promise<Health> {
  return { tone: "neutral", summary: "Connected. It doesn't check anything yet." };
}

export async function ops(): Promise<Figures> {
  return { metrics: [], alerts: [] };
}
