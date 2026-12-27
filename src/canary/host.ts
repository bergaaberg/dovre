/**
 * Unified live canary host combining Git, GitHub, Deploys, Agents, and Now/Today (#664).
 */
export { createCanaryHost } from "./host/build.ts";
export type { CanaryHost, CanaryHostOptions, CheckoutTarget } from "./host/types.ts";
