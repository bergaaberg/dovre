/**
 * Signals: what every pack says needs attention, kept in D1 so it outlives a Worker copy. It rings once,
 * stands until it clears, can be muted, and is said again at 07:00. Core adds it when there's a `DB`.
 */
import type { D1 } from "../db.ts";
import { sendPush, type PushPayload, type Vapid } from "../push.ts";
import type { ActionHandler } from "./actions.ts";
import type { Pack } from "./pack.ts";
import type { PackContribution } from "./projections.ts";
import { morningDigest } from "./signals/digest.ts";
import { evaluate } from "./signals/evaluate.ts";
import { createSignalsActionHandler, signalsPack, type SignalsState } from "./signals/project.ts";
import { createSignalsStore, isMuted } from "./signals/store.ts";

export type SignalsOptions = {
  db: D1;
  vapid: Vapid | null;
  timeZone: string;
  now: () => number;
  /** Whether a command leads somewhere in the workspace as it is now. */
  opens: (command: string) => boolean;
  fetchFn?: typeof fetch;
};

export type Signals = {
  /** Reads what's kept. Never throws: a failed read keeps the last one and says so. */
  load(): Promise<void>;
  pack(): Pack;
  /** The keys of what's muted now, as `tagFor` gives them. */
  muted(): ReadonlySet<string>;
  act: ActionHandler;
  /** On cron: raises, clears and rings, then the digest when it's due. `notified` counts the signals that rang. */
  run(contributions: readonly PackContribution[], openTasks: () => Promise<number | undefined>): Promise<{ notified: number; delivered: number }>;
};

export function createSignals(opts: SignalsOptions): Signals {
  const { now, timeZone } = opts;
  const store = createSignalsStore(opts.db, now);
  let state: SignalsState = { open: [], resolved: [], digests: [] };

  const load = async () => {
    try {
      // The first read sets the tables up, so the others follow it.
      const open = await store.open();
      const [resolved, digests] = await Promise.all([store.resolved(), store.digests()]);
      state = { open, resolved, digests };
    } catch (err) {
      console.error("Signals couldn't be read:", err);
      state = { ...state, problem: "The database didn't answer, so this may be out of date." };
    }
  };

  return {
    load,
    pack: () => signalsPack({ ...state, now: now(), timeZone, opens: opts.opens }),
    muted: () => new Set(state.open.filter((s) => s.origin === "pack" && isMuted(s, now())).map((s) => s.key)),
    act: createSignalsActionHandler(store, now),
    async run(contributions, openTasks) {
      let delivered = 0;
      const send = async (payload: PushPayload) => {
        const report = await sendPush({ db: opts.db, vapid: opts.vapid, fetchFn: opts.fetchFn }, payload, { now: now() });
        delivered += report.sent;
        return report;
      };
      const { told } = await evaluate(store, contributions, { send, now: now(), timeZone });
      await morningDigest(
        store,
        async () => ({ signals: await store.open(), contributions, openTasks: await openTasks() }),
        send,
        now(),
        timeZone,
      );
      await load();
      return { notified: told, delivered };
    },
  };
}
