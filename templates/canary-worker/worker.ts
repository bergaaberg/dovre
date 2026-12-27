/**
 * Hosted Dovre 2.0 canary Worker for {{name}}.
 *
 * To adapt an RPC-only `SKRIBB` service binding (instead of HTTP `/ops/*` endpoints),
 * wrap `env.SKRIBB` into a `ServiceBinding` inside a thin `fetch`/`scheduled` wrapper
 * before delegating to `createHostedCanaryWorker({ wasm })`.
 */
import wasm from "./resolve.wasm";
import { createHostedCanaryWorker } from "dovre/canary/worker.ts";

export default createHostedCanaryWorker({ wasm });
