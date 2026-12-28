/** The commands Logs answers to, and how free text fits in one. */
import type { OperationSpec } from "../operations.ts";
import { type LogWindow, REQUEST_ID, SCRIPT, WINDOWS } from "./observability.ts";

export const LOGS = "packs logs";
const DEFAULT: LogWindow = "24h";

export type LogsPage =
  | { page: "overview"; window: LogWindow }
  | { page: "worker"; worker: string; show: "errors" | "lines"; window: LogWindow }
  | { page: "search"; text: string; worker?: string; window: LogWindow }
  | { page: "request"; id: string; window: LogWindow };

/**
 * A search is part of its command, so its link works in any Worker copy and can be kept. A command
 * takes letters, digits and `-_.@+`, so a space is `+` and anything else is its bytes as `_2F`.
 * `0_` goes in front of a text that doesn't start with a letter or digit, as commands must.
 */
export function wordOf(text: string): string | undefined {
  const word = [...new TextEncoder().encode(text.trim())]
    .map((b) => {
      const c = String.fromCharCode(b);
      return c === " " ? "+" : /[a-zA-Z0-9.@-]/.test(c) ? c : `_${b.toString(16).toUpperCase().padStart(2, "0")}`;
    })
    .join("");
  const safe = /^[a-zA-Z0-9]/.test(word) ? word : `0_${word}`;
  return word && safe.length <= 128 ? safe : undefined;
}

/** What `wordOf` stands for. A word somebody typed by hand, such as `D1_ERROR`, is taken as it is. */
export function textOf(word: string): string {
  const bytes: number[] = [];
  const w = word.replace(/^0_(?=[_.@+-])/, "");
  for (let i = 0; i < w.length; i++) {
    const hex = w[i] === "_" ? /^[0-9A-F]{2}/.exec(w.slice(i + 1))?.[0] : undefined;
    bytes.push(hex ? parseInt(hex, 16) : w[i] === "+" ? 32 : w.charCodeAt(i));
    if (hex) i += 2;
  }
  return new TextDecoder().decode(new Uint8Array(bytes)).trim();
}

/** The command for a page, or undefined for one a command can't carry. */
export function commandOf(p: LogsPage): string | undefined {
  const window = p.window === DEFAULT ? "" : ` --window ${p.window}`;
  switch (p.page) {
    case "overview":
      return window ? `${LOGS} workers${window}` : LOGS;
    case "worker":
      return SCRIPT.test(p.worker) ? `${LOGS} worker ${p.worker}${p.show === "lines" ? " --show lines" : ""}${window}` : undefined;
    case "search": {
      const word = wordOf(p.text);
      // A flag takes no underscore, which only old Workers have in their names.
      return word && (!p.worker || /^[a-zA-Z0-9-]+$/.test(p.worker)) ? `${LOGS} search ${word}${p.worker ? ` --worker ${p.worker}` : ""}${window}` : undefined;
    }
    case "request":
      return REQUEST_ID.test(p.id) ? `${LOGS} request ${p.id}${window}` : undefined;
  }
}

export function pageOf(command: string): LogsPage | undefined {
  const words = command.split(" ");
  if (words[0] !== "packs" || words[1] !== "logs") return undefined;
  const page = words[2] ?? "workers";
  const what = page === "workers" ? undefined : words[3];
  const flags = new Map<string, string>();
  const rest = words.slice(page === "workers" ? 3 : 4);
  for (let i = 0; i < rest.length; i += 2) flags.set(rest[i]!, rest[i + 1] ?? "");
  const window = WINDOWS.find((w) => w.id === (flags.get("--window") ?? DEFAULT))?.id;
  if (!window) return undefined;
  if (page === "workers") return { page: "overview", window };
  if (!what) return undefined;
  if (page === "worker") return SCRIPT.test(what) ? { page, worker: what, show: flags.get("--show") === "lines" ? "lines" : "errors", window } : undefined;
  if (page === "request") return REQUEST_ID.test(what) ? { page, id: what, window } : undefined;
  if (page !== "search") return undefined;
  const text = textOf(what);
  const worker = flags.get("--worker");
  return text && (!worker || SCRIPT.test(worker)) ? { page, text, ...(worker ? { worker } : {}), window } : undefined;
}

const window = { name: "window", kind: "enum" as const, flag: "--window", optional: true, values: WINDOWS.map((w) => w.id), help: `How far back: ${WINDOWS.map((w) => w.id).join(", ")} (${DEFAULT} if left out)` };

export const LOGS_OPERATIONS: readonly OperationSpec[] = [
  {
    id: "logs.workers",
    command: `${LOGS} workers`,
    title: "Workers that logged",
    summary: "Which Workers logged, and how many errors each had",
    pack: "logs",
    params: [window],
  },
  {
    id: "logs.worker",
    command: `${LOGS} worker`,
    title: "Worker logs",
    summary: "One Worker's errors grouped by message, or its newest lines",
    pack: "logs",
    params: [
      { name: "worker", kind: "token", help: "The Worker's script name" },
      { name: "show", kind: "enum", flag: "--show", optional: true, values: ["errors", "lines"], help: "Errors or newest lines" },
      window,
    ],
  },
  {
    id: "logs.search",
    command: `${LOGS} search`,
    title: "Search logs",
    summary: "Log lines holding a text, newest first",
    pack: "logs",
    params: [
      { name: "text", kind: "address", help: "The text to find, with + for a space" },
      { name: "worker", kind: "token", flag: "--worker", optional: true, help: "Only this Worker" },
      window,
    ],
  },
  {
    id: "logs.request",
    command: `${LOGS} request`,
    title: "One request's logs",
    summary: "Everything logged for one request, in order",
    pack: "logs",
    params: [{ name: "id", kind: "token", help: "Its request ID, Ray ID or trace ID" }, window],
  },
];
