/** workerd entries: local/custom createWorker and deployable hosted Cloudflare Worker. */
import { createWorkspaceApp } from "./app.ts";
import type { AuthAdapter } from "./auth.ts";
import { resolver } from "./resolve.ts";

export {
  createHostedWorker,
  createHostedWorker as createHostedCanaryWorker,
  type HostedBindings,
  type HostedBindings as HostedCanaryBindings,
  type HostedWorkerOptions,
  type HostedWorkerOptions as HostedCanaryWorkerOptions,
} from "./hosted-worker.ts";
export type { InstancePackFactory } from "./instance.ts";

export function createWorker(module: WebAssembly.Module, auth: string | AuthAdapter) {
  const app = createWorkspaceApp(resolver(module), auth);
  return { fetch: (request: Request) => app.fetch(request) };
}

/** @deprecated Use `createWorker`. */
export const canaryWorker = createWorker;
