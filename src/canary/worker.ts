/** workerd entry accepting local launch-token string or composable CanaryAuth adapter. */
import { createCanary } from "./app.ts";
import type { CanaryAuth } from "./auth.ts";
import { resolver } from "./resolve.ts";

export function canaryWorker(module: WebAssembly.Module, auth: string | CanaryAuth) {
  const app = createCanary(resolver(module), auth);
  return { fetch: (request: Request) => app.fetch(request) };
}
