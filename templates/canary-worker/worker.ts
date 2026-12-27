/**
 * Hosted Dovre 2.0 canary Worker for {{name}}.
 *
 * An optional `SKRIBB` service binding works as it is, whether it speaks RPC or HTTP
 * (see `../dovre/docs/CANARY-HOSTED.md`).
 */
import wasm from "./resolve.wasm";
import { createHostedCanaryWorker } from "dovre/canary/worker.ts";

export default createHostedCanaryWorker({ wasm });
