/**
 * `#645` PackContribution projection for waiting deploys and recent decisions (#662).
 */
import type { ActivityItem, AttentionItem, PackContribution } from "../projections.ts";
import { filteredDeploys, parseTime, sanitizeText, type DeployDecisionOverlay, type DeployProjectionInput } from "./project.ts";

export function deploysContributions(input: DeployProjectionInput): PackContribution {
  const decided = input.decided ?? new Map<number, DeployDecisionOverlay>();
  const now = input.now ?? Date.now();
  const deploys = filteredDeploys(input.deploys, decided);
  const attention: AttentionItem[] = deploys
    .filter((d) => !decided.has(d.id))
    .map((d) => ({
      id: `deploy-${d.id}`,
      dedupeKey: `deploy-${d.repo}#${d.id}`,
      kind: "pending_decision",
      title: sanitizeText(d.title, 120, `Deploy ${d.id}`),
      note: `${sanitizeText(d.repo, 120)} · ${d.envs.map((e) => sanitizeText(e.name, 40)).filter(Boolean).join(", ")}`,
      timestamp: parseTime(d.createdAt, now),
      command: `packs deploys show ${d.id}`,
      icon: "rocket",
    }));

  const activity: ActivityItem[] = (input.log ?? [])
    .filter((a) => a.kind.startsWith("deploy."))
    .slice(0, 20)
    .map((a) => ({
      id: `deploy-log-${a.id}`,
      title: `${sanitizeText(a.kind, 64)} · ${sanitizeText(a.target, 120)}`,
      note: a.ok ? "done" : sanitizeText(a.error ?? "failed", 160),
      timestamp: parseTime(a.at, now),
      icon: "rocket",
    }));

  return {
    packId: "deploys",
    packName: "Deploys",
    stale: Boolean(input.stale || input.error),
    ...(input.error ? { staleNote: sanitizeText(input.error, 160) } : {}),
    attention,
    activity,
  };
}
