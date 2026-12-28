/** The part of the Workers runtime `signals-entrypoint.ts` uses. An instance's own Workers types take its place there. */
declare module "cloudflare:workers" {
  export class WorkerEntrypoint<Env = unknown> {
    protected env: Env;
  }
}
