/** workerd entries: local/custom canaryWorker and deployable hosted Cloudflare Worker. */
import { createCanary } from "./app.ts";
import type { CanaryAuth } from "./auth.ts";
import { resolver } from "./resolve.ts";

export {
  createHostedCanaryWorker,
  type HostedCanaryBindings,
  type HostedCanaryWorkerOptions,
} from "./hosted-worker.ts";

export function canaryWorker(module: WebAssembly.Module, auth: string | CanaryAuth) {
  const app = createCanary(resolver(module), auth);
  return { fetch: (request: Request) => app.fetch(request) };
}
