import { workspace, type Pack, type View, type Workspace } from "../pack.ts";
import type { PackContribution } from "../projections.ts";

// Never copy a failed pack's handlers, contributions, markup or exception text.
function unavailable(id: string, original = id): Pack {
  const summary = "This pack could not be loaded.";
  return {
    id, name: `Unavailable pack (${original})`, icon: "alert", about: summary, summary,
    entries: [{ id: "error", group: "Unavailable", title: summary, note: "", detail: summary }],
  };
}

export type FailureLog = { failed(what: string, err: unknown): void; ok(what: string): void };

/** Says why a pack failed in the server log: once per reason, not on every rebuild, and again if it comes back. */
export function failureLog(): FailureLog {
  const said = new Map<string, string>();
  return {
    failed(what, err) {
      const why = err instanceof Error ? err.message : String(err);
      if (said.get(what) === why) return;
      said.set(what, why);
      console.error(`${what} could not be loaded:`, err);
    },
    ok: (what) => void said.delete(what),
  };
}

export function addPacks(packs: Pack[], source: string, factory: () => readonly Pack[], log: FailureLog) {
  const what = `Pack source ${source}`;
  try {
    packs.push(...factory());
    log.ok(what);
  } catch (err) {
    log.failed(what, err);
    packs.push(unavailable(source));
  }
}

export function buildWorkspace(label: string, packs: Pack[], home: (contributions: PackContribution[]) => View[], log: FailureLog): Workspace {
  function assemble(group: Pack[]) {
    return workspace(label, group, () => home(group.flatMap((p) => p.contributions ?? [])));
  }
  try {
    const whole = assemble(packs);
    for (const pack of packs) log.ok(`Pack ${pack.id}`);
    return whole;
  } catch {
    // Only pay for repeated validation on a broken build. Reassemble from
    // scratch so no partial registration survives a failed validation.
  }

  const accepted: Pack[] = [];
  const reasons = new Map<Pack, unknown>();
  let pending = packs;
  while (pending.length) {
    const failed: Pack[] = [];
    for (const pack of pending) {
      try {
        assemble([...accepted, pack]);
        accepted.push(pack);
      } catch (err) {
        reasons.set(pack, err);
        failed.push(pack);
      }
    }
    if (failed.length === pending.length) break;
    pending = failed; // Retry forward references once their targets exist.
  }

  // A pair of healthy packs can refer to each other. Try them together
  // without displacing any earlier successful registration.
  if (pending.length >= 3) {
    for (let i = pending.length - 1; i >= 0; i--) {
      const group = [...accepted, ...pending.toSpliced(i, 1)];
      try {
        assemble(group);
        return withErrors(group, [pending[i]]);
      } catch {
        // Other invalid packs remain.
      }
    }
  }
  return withErrors(accepted, pending);

  function withErrors(accepted: Pack[], pending: Pack[]): Workspace {
    let serial = 0;
    const used = new Set(accepted.map((p) => p.id));
    for (const pack of accepted) log.ok(`Pack ${pack.id}`);
    for (const pack of pending) {
      let original = "";
      try {
        const name = pack.id;
        if (typeof name === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(name) && name !== "info") original = name;
      } catch {
        // Even a malformed descriptor gets a safe, unique command.
      }
      let id = original;
      while (!id || used.has(id)) id = `unavailable-${++serial}`;
      log.failed(`Pack ${id}`, reasons.get(pack));
      const error = unavailable(id, original || id);
      try {
        assemble([...accepted, error]);
        accepted.push(error);
        used.add(id);
      } catch {
        // Even a placeholder can exceed the fixed command catalog budget.
      }
    }
    return assemble(accepted);
  }
}
