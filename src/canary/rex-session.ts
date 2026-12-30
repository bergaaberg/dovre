/** Which Rex session agents run in on one's own machine, chosen on the Agents page and kept in the database. */
import type { RexSessionName } from "../bridge/rex.ts";
import { type KvStore, scopedKv } from "./persistence.ts";

const KEY = "rex-session";

export async function createRexSession(kv: KvStore) {
  const store = scopedKv(kv, "shell");
  const read = (raw: string | null): RexSessionName | undefined => {
    try {
      const { id, label } = JSON.parse(raw ?? "null") as RexSessionName;
      return typeof id === "string" && id && typeof label === "string" ? { id, label } : undefined;
    } catch {
      return undefined;
    }
  };
  let chosen = read(await store.get(KEY));
  return {
    get: () => chosen,
    /** What to look for in Rex: its id, so it can be renamed, then its name, so it can be made again. */
    names: (): string[] => (chosen ? [chosen.id, chosen.label].filter(Boolean) : []),
    async set({ id, label }: RexSessionName) {
      await store.put(KEY, JSON.stringify({ id, label }));
      chosen = { id, label };
    },
  };
}

export type RexSessionChoice = Awaited<ReturnType<typeof createRexSession>>;
