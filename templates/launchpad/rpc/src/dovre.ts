/** Dovre's way in, over a service binding. It has no public address. */
import { WorkerEntrypoint } from "cloudflare:workers";
import { health, ops } from "./ops.ts";

export class Ops extends WorkerEntrypoint {
  health() {
    return health();
  }
  ops() {
    return ops();
  }
}
