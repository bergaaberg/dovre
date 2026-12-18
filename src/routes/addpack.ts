/**
 * Add (#88): a pack from dovre-packs this instance doesn't list. Locally a job on the copies, hosted
 * a PR on the instance repo (src/actions/addpack.ts). The Packs page's Add posts here.
 */
import { proposeAdd } from "../actions/addpack.ts";
import { actionsOf, logAction } from "../actions/deploys.ts";
import type { ToAdd } from "../packs/copies.ts";
import type { Listed } from "../packs/releases.ts";
import type { AppScope } from "./scope.ts";

type Scope = Pick<AppScope, "env" | "deps" | "hosted" | "packs" | "hidden" | "onboarding" | "setupOf" | "setupLeft" | "packIds" | "instanceRepo" | "opening" | "releases" | "packsGet" | "ghe">;

/** Hosted: each pack to add, with its newest Add from the log (the PR it opened, or why not) or one opening now. */
export async function hostedAdds(s: Pick<Scope, "env" | "opening">, listed: Listed[]): Promise<ToAdd[]> {
  const log = await actionsOf(s.env.DB, "packs.add").catch(() => []);
  return listed.map((l) => {
    if (s.opening.has(l.id)) return { ...l, job: { at: Date.now(), state: "running" as const, step: "opening a PR" } };
    const a = log.find((x) => x.target === l.id);
    if (!a) return l;
    const at = Date.parse(a.at);
    return { ...l, job: a.ok ? { at, state: "done" as const, step: "PR opened; merge it, then deploy", url: a.detail ?? undefined } : { at, state: "failed" as const, step: a.error ?? "failed" } };
  });
}

/** Add (#88): a pack from dovre-packs this instance doesn't list. The Packs page's Add comes here. */
export async function addPack(s: Scope, id: string, o: { waitUntil?: (p: Promise<unknown>) => void; publish?: () => void } = {}): Promise<{ ok: true } | { ok: false; why: string; missing?: boolean }> {
  if (s.packIds().includes(id)) return { ok: false, why: "It's here already." };
  if (s.hosted) {
    const repo = s.instanceRepo();
    const l = s.releases?.get()?.listed.find((x) => x.id === id);
    if (!repo || !l) return { ok: false, why: "dovre-packs has no such pack, or this instance can't add one.", missing: true };
    if (s.opening.has(id)) return { ok: true };
    s.opening.add(id);
    const work = proposeAdd(s.ghe, s.packsGet, { repo, id })
      .then(
        (pr) => logAction(s.env.DB, { kind: "packs.add", target: id, detail: pr.url, ok: true }),
        (e: unknown) => logAction(s.env.DB, { kind: "packs.add", target: id, ok: false, error: String((e as Error)?.message ?? e).slice(0, 300) }),
      )
      .catch(() => {})
      .finally(() => {
        s.opening.delete(id);
        o.publish?.();
      });
    o.waitUntil?.(work);
    return { ok: true };
  }
  const copies = s.deps.packs?.copies;
  if (!copies) return { ok: false, why: "Packs can't be added on this machine.", missing: true };
  const r = copies.add(id, (ok, detail) => void logAction(s.env.DB, { kind: "packs.add", target: id, detail, ok }).catch(() => {}));
  if (!r.ok) await logAction(s.env.DB, { kind: "packs.add", target: id, ok: false, error: r.why }).catch(() => {});
  return r;
}

