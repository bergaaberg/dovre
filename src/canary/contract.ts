/**
 * The contract for a pack that lives outside core (#625, draft and private).
 *
 * A pack has three stages, and only reading and writing can reach anything:
 *
 *   read   `sources.*.load(ctx)`  on the host's schedule, never while a page is drawn
 *          `details.load(ctx)`    one record, when it's opened
 *   show   `show(input)`          pure and synchronous: data in, blocks out, no context
 *   write  `actions.*.run(ctx)`   only after a `POST /act` from its page
 *
 * What a pack hands over is checked on its own (`pack-runtime.ts`), so one that fails is its own
 * page saying so, and never the workspace's problem.
 */
import type { D1 } from "../db.ts";
import type { IconName } from "../ui/icons.ts";
import type { ActionDescriptor, LeafBlock, PackPage } from "./blocks.ts";
import type { ExecutionMode, SettingField } from "./hosted.ts";
import type { Entry, Pack } from "./pack.ts";
import type { KvStore, PackMigration } from "./persistence.ts";
import type { Fact, Many, PackUi } from "./pack-ui.ts";
import type { PackContribution } from "./projections.ts";
import type { HostServices } from "./services.ts";
import type { SourceStatus } from "./snapshot.ts";

/**
 * What a source or an action may reach. `show` gets none of it.
 *
 * A pack never runs programs. What it needs from the machine or the code host is one of the host's
 * services (`services.ts`); using one this Dovre doesn't have throws, and the source says why.
 */
export type PackContext = HostServices & {
  /** The pack's own declared settings, defaults filled in. A key it didn't declare isn't here. */
  readonly settings: Readonly<Record<string, string>>;
  /** The database, for a pack with `migrations`. For any other pack, reading this throws. */
  readonly db: D1;
  /** Small state under the pack's own keys. */
  readonly kv: KvStore;
  /** Where a sign-in on another site comes back to, for a pack with `signIn`. Reading it throws for any other, and hosted. */
  readonly callbackUrl: string;
  /** Where apps send to, and the token they need, for a pack with `ingest`. Reading it throws for any other, and hosted. */
  readonly ingest: IngestAccess;
  now(): number;
  log(line: string): void;
};

/**
 * A sign-in on another site, such as OAuth, that ends with the browser sent to `ctx.callbackUrl`.
 * An action starts it: it makes the address to go to and answers with it as `goTo`.
 */
export type SignInDefinition = {
  /**
   * Anyone can call this address, and nobody is known to be signed in. Take it only when `params` has
   * a one-time state that this pack made, not long ago. The message is shown to whoever came, and when
   * it went well the browser goes on to the pack's page.
   */
  finish(ctx: PackContext, params: Readonly<Record<string, string>>): Promise<{ ok: boolean; message: string }>;
};

/** A pack's address for apps to send to, and its one token. */
export type IngestAccess = {
  /** What an app posts to, with a path of its own after it: `<url>/v1/traces`. */
  readonly url: string;
  /** When its token was made and last used. Undefined without one: then nothing gets in. */
  token(): Promise<{ madeAt: number; usedAt?: number } | undefined>;
  /**
   * Makes the token, in place of any earlier one. This is the only time it can be read, as Dovre keeps
   * a hash: show it on the page for a short while, from memory. Never log it or put it in a message.
   */
  newToken(): Promise<string>;
  /** Shuts the address. */
  revoke(): Promise<void>;
};

/** What an app sent. Its token, address and other headers stay with the host. */
export type IngestInput = { path: string; body: Uint8Array; contentType: string; contentEncoding: string };

/**
 * Takes what other apps post, such as telemetry, at `ctx.ingest.url`. The host has checked the token,
 * the size and the rate. The token only lets an app send: answer with no more than how that went.
 * What came in shows when the pack's sources next read.
 */
export type IngestDefinition = {
  /** The largest body, 4 MB otherwise. It's counted as sent, so a pack that unpacks has its own limit. */
  maxBytes?: number;
  /** Requests a minute, 600 otherwise. */
  perMinute?: number;
  take(ctx: PackContext, input: IngestInput): Promise<{ status: number; body?: string | Uint8Array; contentType?: string }>;
};

/**
 * Files a person drops on the pack's page, or picks there. They come one at a time, from a signed-in
 * page of Dovre's own, and only with one of the endings in `accept`. A browser never says where a file
 * was, so what the pack gets is a copy.
 */
export type FilesDefinition = {
  /** What to drop, such as "Drop a CSV or Parquet file". */
  label: string;
  /** Endings in small letters, with the dot: `.csv`. The name says nothing sure about what's inside. */
  accept: readonly string[];
  /** The largest file, 256 MB otherwise. */
  maxBytes?: number;
  /**
   * `name` is what the person's file is called: clean it before it's part of a path. `body` fails when
   * the file is too big or stops halfway, so put it in its place only when it has ended. The host
   * reads the pack's sources again afterwards, and `next` opens what became of it.
   */
  take(ctx: PackContext, file: { name: string; body: ReadableStream<Uint8Array> }): Promise<ActionOutcome>;
};

/** One thing a pack's own page can ask it for. */
export type CallDefinition = {
  /** What it does, in a few words. */
  about: string;
  /**
   * It changes something: Dovre then logs that it ran and how it went, nothing of what was in it, and
   * reads the pack's sources again. It runs on the first press, and Dovre doesn't check that the page was
   * up to date, so check the real thing first. What can't be undone, or what reaches a customer or the
   * public, is an action with `clicks: "twice"` instead.
   */
  writes?: boolean;
  /**
   * `input` is whatever the page sent: check it. Answer with a value, or with several as they come (an
   * async generator). They go to that page as JSON and nowhere else, so what should be read there, such
   * as a refusal, is a value too. What it throws goes to Dovre's log, so keep what's private out of it.
   * `signal` ends when the page is left or gives up. One that writes and doesn't look at it carries on.
   */
  run(ctx: PackContext, input: unknown, opts: { signal: AbortSignal }): unknown;
};

/**
 * A page the pack draws itself in the browser, for what the blocks can't do: results while typing, or
 * something that changes step by step. It's shown under the page's own blocks. Terminal and the
 * CLI have the blocks and a line that says there's more, so let the blocks say what the page is for.
 */
export type AppDefinition = {
  /**
   * An ES module as text, with no imports: `export default function ({ root, call, signal, onChange, motion })`. It
   * draws in `root` and asks with `await call(name, input, { signal, onValue })`, which gives the last value.
   * What it drew stays while the blocks around it are swapped for newer ones: `onChange(fn)` calls `fn`
   * after each time, to ask again for what may be out of date.
   * `motion` is Dovre's own, and does nothing for someone who wants less of it or can't see the page:
   * `animate(el, frames, ms, delay)` lets something settle, `count(el, text)` changes a number by its
   * digits, and `paint(parent, name, ms, render)` adds a canvas (`canvas[data-ridge="name"]`, which the
   * styles give a size) and calls `render({ ctx, w, h, p, t, line, dot, accent, muted, paper })` until
   * `ms` has gone or its `cancel()` is called. With `Infinity` it waits for that, or for the page to be hidden.
   * It runs as Dovre's own page, so text from elsewhere goes in as `textContent`, never as HTML.
   */
  script: string;
  /**
   * CSS, on Dovre's `--cx-…` tokens. It holds inside `root` only, and nothing drawn there leaves its box:
   * `position: fixed` is placed in it too. Buttons and fields have Dovre's look without any; `primary` is
   * for the one main button, and `danger` for one that removes something.
   */
  styles?: string;
  /**
   * It shows what the page's `"blocks"` say and more, so Workspace has it in their place, first on the page.
   * `"page"` is for one that can do all the page's actions too. Terminal, the CLI and a hosted Dovre have
   * what it covers, and so does Workspace when the script fails or the browser runs none.
   */
  covers?: "blocks" | "page";
  calls?: Readonly<Record<string, CallDefinition>>;
};

export type SourceDefinition<T> = {
  /** Its name on the status page; the key otherwise. */
  label?: string;
  /** Throw when the read fails. The last good data stays, marked stale. Never answer empty instead. */
  load(ctx: PackContext): Promise<T>;
  isEmpty?(data: T): boolean;
  /** Milliseconds between reads; the host's own interval otherwise. Hosted there's no timer: every refresh reads. */
  everyMs?: number;
  staleMs?: number;
};

/** What `show` sees of a source: its data, and how far to trust it. */
export type SourceView<T> = Pick<SourceStatus<T>, "state" | "data" | "error" | "updatedAt">;

/** Offers one of the pack's `actions` on a page or a record. The host fills in the operation and write kind. */
export type ActionUse = Omit<ActionDescriptor, "op" | "writeKind" | "bulk"> & {
  /** A key of the pack's `actions`. */
  do: string;
};

export type PackShown = Pick<Pack, "summary" | "badge" | "layout"> & {
  entries?: (Omit<Entry, "actions"> & { actions?: ActionUse[] })[];
  page?: Omit<PackPage, "actions"> & { actions?: ActionUse[] };
  /** What it puts in Now, Today and Needs. */
  home?: Pick<PackContribution, "attention" | "agenda" | "activity">;
};

/** Reads more about a record when it's opened, and again before every write from its page. */
export type DetailsDefinition<T> = {
  /** `id` is the record's, as the pack gave it when a command can carry it (`ui.record`). */
  load(ctx: PackContext, record: { id: string; viewer?: string }): Promise<T>;
  /** Added under what the record already shows. Pure, like the pack's own `show`. */
  show(input: { data: T; id: string; now: number; ui: PackUi }): {
    facts?: Many<Fact>;
    blocks?: Many<LeafBlock>;
    actions?: Many<ActionUse>;
  };
};

export type ActionRun = {
  /** What the write acts on, from the page the server built and never from the form. */
  target: Readonly<Record<string, string>>;
  /** The descriptor's fields, already checked against it. */
  fields: Readonly<Record<string, string>>;
  /** The version the person saw. It matched the last snapshot, so check it against the real thing too. */
  version: string;
  /** Hosted, the verified email of whoever pressed. Undefined locally. */
  viewer?: string;
};

export type ActionOutcome = {
  ok: boolean;
  message: string;
  /** The command to show afterwards, when the one it was done from is gone. */
  next?: string;
  /** An https address to send the browser to: the other site's own page, for a pack with `signIn`. */
  goTo?: string;
};

export type ActionDefinition = {
  /** What it does, in a few words, for the list of a pack's writes. */
  about: string;
  /** One press, unless this says twice: only for what can't be undone, or reaches a customer or the public. */
  clicks?: "once" | "twice";
  /** Re-check, then write. The host logs the outcome and reads the pack's sources again. */
  run(ctx: PackContext, input: ActionRun): Promise<ActionOutcome>;
};

export type PackDefinition<S extends Record<string, unknown> = Record<string, unknown>> = {
  id: string;
  name: string;
  icon: IconName;
  about: string;
  shortcut?: string;
  /** Where it runs; anywhere otherwise. */
  execution?: ExecutionMode;
  settings?: readonly SettingField[];
  /** Its own tables, each named `<id>_…`. Append only. */
  migrations?: readonly PackMigration[];
  sources?: { [K in keyof S]: SourceDefinition<S[K]> };
  /** Wrap it in `details()`. Without it, a record shows only what `show` gave it. */
  details?: DetailsDefinition<any>;
  actions?: Readonly<Record<string, ActionDefinition>>;
  signIn?: SignInDefinition;
  ingest?: IngestDefinition;
  /** Files dropped on its page. Local only. */
  files?: FilesDefinition;
  /** A page it draws itself. Local only. */
  app?: AppDefinition;
  /**
   * Everything it shows, for one viewer. Its links go to its own commands. Called on every change
   * and once per viewer, so leave out what `viewer` may not see. Without a `viewer` it's the view
   * everyone shares: hosted, Signals keeps what that one flags and rings everyone for it.
   * Draw with `ui`: it makes text, ids and long lists fit what a page takes.
   */
  show(input: { sources: { [K in keyof S]: SourceView<S[K]> }; viewer?: string; now: number; ui: PackUi }): PackShown;
};

/** A definition with its source types settled, as the host takes them. */
export type AnyPack = PackDefinition<any>;

/** Declares one source. Its type is what `load` answers, and `show` sees it as that. */
export function source<T>(s: SourceDefinition<T>): SourceDefinition<T> {
  return s;
}

/** Declares what a record reads when it's opened, so its `show` knows the type. */
export function details<T>(d: DetailsDefinition<T>): DetailsDefinition<T> {
  return d;
}

/** Declares a pack. Wrap each of its sources in `source()`, so `show` knows their types. */
export function definePack<S extends Record<string, unknown>>(pack: PackDefinition<S>): AnyPack {
  return pack;
}
