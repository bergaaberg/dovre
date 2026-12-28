/**
 * Signals over RPC, for another Worker with a service binding to this one: `raise` and `resolve`.
 * An instance exports it from its Worker: `export { Signals } from "dovre/canary/signals-entrypoint.ts"`.
 */
import { WorkerEntrypoint } from "cloudflare:workers";
import { raiseReport, type Report, resolveReport } from "./signals/report.ts";

export class Signals extends WorkerEntrypoint<Record<string, unknown>> {
  raise(input: Report): Promise<{ id: number }> {
    return raiseReport(this.env, input);
  }
  resolve(dedupeKey: string): Promise<boolean> {
    return resolveReport(this.env, dedupeKey);
  }
}
