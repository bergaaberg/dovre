/**
 * Unified live canary host combining Git, GitHub, Deploys, Agents, and Now/Today (#664).
 */
export { createWorkspaceHost, createWorkspaceHost as createCanaryHost } from "./host/build.ts";
export type { WorkspaceHost, WorkspaceHostOptions, CheckoutTarget } from "./host/types.ts";
