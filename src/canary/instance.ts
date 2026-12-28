/**
 * An instance's own packs: how a repo that isn't this one hands packs to `createHostedWorker`.
 * Core reads them, shows them, sends them their actions and pushes what they report, and never
 * knows which app a pack is for.
 */
import type { ActionHandler } from "./actions.ts";
import { hostedOnlyPack } from "./hosted.ts";
import type { Pack } from "./pack.ts";
import type { PackContribution } from "./projections.ts";

export type InstanceContext = {
  /** The Worker's bindings, vars and secrets, as Cloudflare gives them. */
  env: Readonly<Record<string, unknown>>;
  now: () => number;
};

export type InstancePack = {
  /** The same as its `Pack`'s id; its actions are the ops that start with `<id>.`. */
  id: string;
  /** Reads what the pack shows: before the first page, on every background refresh, on cron and after a write. */
  refresh?(): Promise<void>;
  /** The pack as it stands, from what `refresh` kept. Called often, so it only builds. */
  pack(): Pack;
  /** Does one of the pack's confirmed actions. Core has checked it and logs it, and refreshes everything afterwards. */
  act?: ActionHandler;
};

/** Called once per Worker copy, so what a pack keeps lives in the closure. */
export type InstancePackFactory = (ctx: InstanceContext) => InstancePack;

/** What core's own actions start with (`hosted-actions.ts`). */
export const RESERVED: ReadonlySet<string> = new Set(["tasks", "deploys", "db", "system", "signals"]);
/** A pack that hasn't read by now is shown as it stands, and its read goes on. */
const REFRESH_MS = 15_000;

export type InstancePacks = {
  refresh(): Promise<void>;
  packs(): Pack[];
  contributions(): PackContribution[];
  /** The pack that does `op`, when one does. */
  handlerFor(op: string): ActionHandler | undefined;
};

export function createInstancePacks(
  factories: readonly InstancePackFactory[],
  ctx: InstanceContext,
  opts: { refreshMs?: number } = {},
): InstancePacks {
  const all = factories.map((make) => make(ctx));
  const byId = new Map<string, InstancePack>();
  for (const p of all) {
    if (!/^[a-z][a-z0-9-]*$/.test(p.id) || RESERVED.has(p.id)) throw new Error(`An instance pack can't be called "${p.id}"`);
    if (byId.has(p.id)) throw new Error(`Two instance packs are called "${p.id}"`);
    byId.set(p.id, p);
  }

  const refreshOne = async (p: InstancePack) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        p.refresh?.(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("still reading")), opts.refreshMs ?? REFRESH_MS);
        }),
      ]);
    } catch (err) {
      console.error(`refresh(${p.id}) failed:`, err);
    } finally {
      clearTimeout(timer);
    }
  };

  const build = (p: InstancePack): Pack => {
    try {
      const pack = p.pack();
      if (pack.id !== p.id) throw new Error(`Its pack is called "${pack.id}"`);
      return pack;
    } catch (err) {
      console.error(`pack(${p.id}) failed:`, err);
      return {
        ...hostedOnlyPack({ id: p.id, name: p.id, icon: "alert", about: "This pack couldn't be shown.", reason: "This pack couldn't be shown. The Worker's log says why." }),
        summary: "Unavailable",
        contributions: { packId: p.id, stale: true, staleNote: "This pack couldn't be shown." },
      };
    }
  };

  return {
    refresh: async () => {
      await Promise.all(all.map(refreshOne));
    },
    packs: () => all.map(build),
    contributions: () => all.flatMap((p) => build(p).contributions ?? []),
    handlerFor: (op) => byId.get(op.split(".", 1)[0]!)?.act,
  };
}
