/** Local workerd experiment. Hosts outside loopback are refused by createCanary. */
import { createCanary } from "./app.ts";
import { resolver } from "./resolve.ts";

export function canaryWorker(module: WebAssembly.Module, launchToken: string) {
  const app = createCanary(resolver(module), launchToken);
  return { fetch: (request: Request) => app.fetch(request) };
}
