/**
 * The 2.0 pack SDK for tests, as `dovre/canary/sdk-testing.ts`, next to `dovre/canary/sdk.ts`.
 * Not for a pack's own files: it mounts the whole app.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export { recentActions } from "../actions/deploys.ts";
export { actingAs } from "../actor.ts";
export { openDb } from "../db.ts";
export { createWorkspaceApp } from "./app.ts";
export { hostedAccessAuth } from "./auth.ts";
export { startPacks, type TestPacksOptions } from "./contract-testing.ts";
export { createWorkspaceHost } from "./host.ts";
export { createHostedWorker, type HostedBindings } from "./hosted-worker.ts";
export { createInstancePacks } from "./instance.ts";
export * from "./mcp.ts";
export { projectNotifications } from "./notifications.ts";
export { openView, viewFor, workspace } from "./pack.ts";
export { resolver } from "./resolve.ts";
export * from "./view.ts";

/** One of core's wasm modules as `pnpm canary:build` left it, or undefined when it hasn't run. */
export function builtWasm(name: string): WebAssembly.Module | undefined {
  const file = join(import.meta.dirname, "..", "..", "dist", "canary", `${name}.wasm`);
  return existsSync(file) ? new WebAssembly.Module(readFileSync(file)) : undefined;
}
