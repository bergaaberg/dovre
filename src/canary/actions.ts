/**
 * Generic 1C write-action dispatcher for the canary (`POST /act`, #663).
 *
 * Validates command, descriptor ID/op, optimistic version, and typed form fields
 * before invoking the host-supplied handler, and logs every attempt to `actions`.
 */
import { logAction } from "../actions/deploys.ts";
import type { D1 } from "../db.ts";
import type { ActionDescriptor, ActionField } from "./blocks.ts";
import type { CallDone } from "./pack-app.ts";
import type { PackRuntime } from "./pack-runtime.ts";
import { openView, type View, type Workspace } from "./pack.ts";

export type ActionInput = {
  command: string;
  actionId: string;
  op: string;
  version: string;
  fields: Record<string, string>;
  viewer?: string;
};

export type ActionResult = {
  ok: boolean;
  message: string;
  redirect?: string;
  /** The command to show afterwards, when the one it was done from is gone or done with. */
  next?: string;
  /** An https address outside Dovre to go to instead of a page here. The host has checked it. */
  goTo?: string;
};

export type ActionHandler = (
  input: ActionInput,
  descriptor: ActionDescriptor,
  view: View,
) => Promise<ActionResult>;

export type ActionConfig = {
  handle: ActionHandler;
  /** Gives a pack a file from its page. Undefined when no such pack takes any. */
  files?: (id: string, name: string, request: Request) => Promise<ActionResult | undefined>;
  /** Pages that packs draw themselves: their files, and what those pages ask for. */
  apps?: { file: PackRuntime["appFile"]; call(id: string, name: string, request: Request, done: CallDone): Promise<Response | undefined> };
  db?: D1;
  clicks?: Map<string, string>;
};

const CONTROL_BIDI_RE = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;

function validateField(
  field: ActionField,
  params: URLSearchParams,
): { ok: true; value: string } | { ok: false; message: string } {
  const raw = params.get(`field_${field.name}`) ?? params.get(field.name);
  if (field.kind === "checkbox") {
    const checked = raw === "on" || raw === "true" || raw === "1";
    return { ok: true, value: checked ? "true" : "false" };
  }
  const long = field.kind === "textarea";
  const value = (raw ?? field.defaultValue ?? "").replace(/\r\n?/g, "\n").trim();
  const max = field.maxLength ?? 500;
  if (value.length > max) return { ok: false, message: `${field.label} is too long: ${value.length} characters, and ${max} is the most.` };
  // Lines and tabs belong in a letter.
  if (CONTROL_BIDI_RE.test(long ? value.replace(/[\n\t]/g, "") : value)) {
    return { ok: false, message: `Invalid value for ${field.label}.` };
  }
  if (field.kind === "select") {
    const allowed = new Set((field.options ?? []).map((o) => o.value));
    if (!allowed.has(value)) {
      return { ok: false, message: `Invalid choice for ${field.label}.` };
    }
    return { ok: true, value };
  }
  if (field.required && !value) {
    return { ok: false, message: `${field.label} is required.` };
  }
  return { ok: true, value };
}

export async function dispatchAction(
  views: Workspace,
  params: URLSearchParams,
  handler: ActionHandler,
  opts?: { db?: D1; viewer?: string },
): Promise<ActionResult & { command?: string }> {
  const command = (params.get("command") ?? "").trim();
  const actionId = (params.get("actionId") ?? "").trim();
  const op = (params.get("op") ?? "").trim();
  const version = params.get("version") ?? "";

  const { view, problem }: { view?: View; problem?: string } = command ? await openView(views, command) : {};
  if (!view) {
    return { ok: false, message: "Unknown target view." };
  }
  const descriptor = view.actions?.find((a) => a.id === actionId && a.op === op);
  if (!descriptor) {
    return { ok: false, command, message: problem ? `Nothing changed, because the current state couldn't be read: ${problem}` : "Action is no longer available." };
  }

  const audit = async (ok: boolean, message: string) => {
    if (!opts?.db) return;
    await logAction(opts.db, {
      kind: descriptor.writeKind,
      // The log is kept, so a looked-up person's address stays out of it.
      target: `${command.replace(/\S+@\S+/g, "(address)")} ${descriptor.op}`,
      ok,
      ...(ok ? {} : { error: message }),
    });
  };

  if (version !== descriptor.version) {
    const msg = "Target changed since this page loaded. Reload and try again.";
    await audit(false, msg);
    return { ok: false, command, message: msg };
  }

  const fields: Record<string, string> = {};
  for (const field of descriptor.fields ?? []) {
    const check = validateField(field, params);
    if (!check.ok) {
      await audit(false, check.message);
      return { ok: false, command, message: check.message };
    }
    fields[field.name] = check.value;
  }

  try {
    const result = await handler(
      { command, actionId, op, version, fields, ...(opts?.viewer ? { viewer: opts.viewer } : {}) },
      descriptor,
      view,
    );
    await audit(result.ok, result.message);
    return { ...result, command: (result.ok && result.next) || command };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Action failed.";
    await audit(false, msg);
    return { ok: false, command, message: msg };
  }
}
