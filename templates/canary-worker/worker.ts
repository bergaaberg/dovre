/**
 * Hosted Dovre 2.0 canary Worker for {{name}}.
 *
 * Your own packs go in as `packs` (see `../dovre/docs/CANARY-HOSTED.md`).
 */
import wasm from "./resolve.wasm";
import { createHostedWorker } from "dovre/canary/worker.ts";

export default createHostedWorker({ wasm });
