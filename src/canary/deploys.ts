/**
 * Dual-projection canary pilot for the core `deploys` pack (#662).
 */
export { deploysCanaryPack } from "./deploys/project.ts";
export type { DeployDecisionOverlay, DeployProjectionInput } from "./deploys/project.ts";
export { deploysContributions } from "./deploys/contributions.ts";
export { decideHostedDeploy, rejectHostedSuperseded } from "./deploys/hosted.ts";
export { executeDeployAction } from "./deploys/actions.ts";
export type {
  DecideFn,
  DeployActionOp,
  DeployActionRequest,
  DeployActionResult,
  RejectSupersededFn,
} from "./deploys/actions.ts";
