import {
  BLOCK_LIMITS,
  type ActionDescriptor,
  type ActionField,
  type ActionFieldAssist,
  type ActionOption,
  type BlockValidationOptions,
  type BulkActionSpec,
  type FieldValue,
  type Tone,
} from "./types.ts";

const TONES = new Set<string>(["neutral", "ok", "warn", "bad", "accent"]);
const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,63}$/;
const KEY_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const WRITE_KIND_RE = /^[a-z][a-z0-9._-]{0,63}$/;
/** The last positional word may be an email address. */
const COMMAND_RE = /^[a-zA-Z0-9-]+(?: [a-zA-Z0-9-]+)*(?: [a-zA-Z0-9][a-zA-Z0-9._@+-]*)?(?: --[a-z][a-z0-9-]* [a-zA-Z0-9-]+)*$/;
const CONTROL_BIDI_RE = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;
const HTML_TAG_RE = /<\/?[a-zA-Z!][^>]*>/;
const INLINE_STYLE_RE = /\bstyle\s*=/i;
const BAD_SCHEME_RE = /\b(?:javascript|data|vbscript)\s*:/i;

export function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function assertText(value: unknown, max: number, path: string, allowEmpty = false): string {
  if (typeof value !== "string") throw new Error(`Invalid text at ${path}`);
  if (!allowEmpty && value.trim().length === 0) throw new Error(`Empty text at ${path}`);
  if (value.length > max) throw new Error(`Text too long at ${path} (max ${max})`);
  if (CONTROL_BIDI_RE.test(value)) throw new Error(`Control character rejected at ${path}`);
  if (HTML_TAG_RE.test(value)) throw new Error(`HTML markup rejected at ${path}`);
  if (INLINE_STYLE_RE.test(value)) throw new Error(`Inline style rejected at ${path}`);
  if (BAD_SCHEME_RE.test(value)) throw new Error(`Unsafe URL scheme rejected at ${path}`);
  return value;
}

export function assertOptionalText(value: unknown, max: number, path: string): string | undefined {
  if (value === undefined) return undefined;
  return assertText(value, max, path, false);
}

/**
 * What a text field starts with. It's shown escaped and comes back as it is when saved, so it's held
 * to what the field itself takes, and never to what prose on a page may look like.
 */
function assertStartValue(value: unknown, kind: "text" | "textarea", max: number, path: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error(`Invalid text at ${path}`);
  if (value.length > max) throw new Error(`Text too long at ${path} (max ${max})`);
  if (CONTROL_BIDI_RE.test(kind === "textarea" ? value.replace(/[\n\t]/g, "") : value)) throw new Error(`Control character rejected at ${path}`);
  return value;
}

export function assertId(value: unknown, path: string): string {
  if (typeof value !== "string" || !ID_RE.test(value)) throw new Error(`Invalid id at ${path}`);
  return value;
}

export function assertKey(value: unknown, path: string): string {
  if (typeof value !== "string" || !KEY_RE.test(value)) throw new Error(`Invalid key at ${path}`);
  return value;
}

export function assertTone(value: unknown, path: string): Tone | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !TONES.has(value)) throw new Error(`Invalid tone at ${path}`);
  return value as Tone;
}

export function assertCommand(
  value: unknown,
  path: string,
  opts?: BlockValidationOptions,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > BLOCK_LIMITS.maxCommand || !COMMAND_RE.test(value)) {
    throw new Error(`Invalid command at ${path}`);
  }
  if (opts?.knownCommands && !opts.knownCommands.has(value)) {
    if (!opts.isValidCommand || !opts.isValidCommand(value)) {
      throw new Error(`Unknown command reference "${value}" at ${path}`);
    }
  } else if (opts?.isValidCommand && !opts.isValidCommand(value)) {
    throw new Error(`Unknown command reference "${value}" at ${path}`);
  }
  return value;
}

/** An address outside Dovre: https, and no sign-in in it. */
export function assertUrl(value: unknown, path: string): string {
  const url = typeof value === "string" && value.length <= 2000 && URL.canParse(value) ? new URL(value) : undefined;
  if (url?.protocol !== "https:" || url.username || url.password) throw new Error(`Invalid address at ${path}`);
  return url.href;
}

export function validateFields(
  fields: unknown,
  opts?: BlockValidationOptions,
  path = "fields",
): FieldValue[] {
  if (!Array.isArray(fields)) throw new Error(`Expected array at ${path}`);
  if (fields.length > BLOCK_LIMITS.maxProperties) {
    throw new Error(`Too many fields at ${path} (max ${BLOCK_LIMITS.maxProperties})`);
  }
  return fields.map((item, i) => {
    const p = `${path}[${i}]`;
    if (!isRecord(item)) throw new Error(`Expected object at ${p}`);
    if (item.mono !== undefined && typeof item.mono !== "boolean") {
      throw new Error(`Invalid mono flag at ${p}`);
    }
    if (item.url !== undefined && item.command !== undefined) throw new Error(`A field leads to one place, at ${p}`);
    return {
      label: assertText(item.label, BLOCK_LIMITS.maxLabel, `${p}.label`),
      value: assertText(item.value, BLOCK_LIMITS.maxText, `${p}.value`, true),
      ...(item.tone !== undefined ? { tone: assertTone(item.tone, `${p}.tone`) } : {}),
      ...(item.command !== undefined ? { command: assertCommand(item.command, `${p}.command`, opts) } : {}),
      ...(item.url !== undefined ? { url: assertUrl(item.url, `${p}.url`) } : {}),
      ...(item.mono !== undefined ? { mono: item.mono } : {}),
    };
  });
}

export function validateActions(
  actions: unknown,
  path = "actions",
): ActionDescriptor[] {
  if (!Array.isArray(actions)) throw new Error(`Expected array at ${path}`);
  if (actions.length > BLOCK_LIMITS.maxActions) {
    throw new Error(`Too many actions at ${path} (max ${BLOCK_LIMITS.maxActions})`);
  }
  const seenIds = new Set<string>();
  return actions.map((item, i) => {
    const p = `${path}[${i}]`;
    if (!isRecord(item)) throw new Error(`Expected object at ${p}`);
    const id = assertId(item.id, `${p}.id`);
    if (seenIds.has(id)) throw new Error(`Duplicate action id "${id}" at ${p}`);
    seenIds.add(id);
    if (typeof item.op !== "string" || !KEY_RE.test(item.op.replaceAll(".", "_"))) {
      throw new Error(`Invalid action op at ${p}.op`);
    }
    if (typeof item.writeKind !== "string" || !WRITE_KIND_RE.test(item.writeKind)) {
      throw new Error(`Invalid writeKind at ${p}.writeKind`);
    }
    const label = assertText(item.label, BLOCK_LIMITS.maxLabel, `${p}.label`);
    const question = assertText(item.question, BLOCK_LIMITS.maxQuestion, `${p}.question`);
    const version = assertText(item.version, BLOCK_LIMITS.maxLabel, `${p}.version`);
    const tone = assertTone(item.tone, `${p}.tone`);
    let fields: ActionField[] | undefined;
    if (item.fields !== undefined) {
      if (!Array.isArray(item.fields)) throw new Error(`Expected array at ${p}.fields`);
      if (item.fields.length > BLOCK_LIMITS.maxActionFields) {
        throw new Error(`Too many action fields at ${p}.fields (max ${BLOCK_LIMITS.maxActionFields})`);
      }
      const seenNames = new Set<string>();
      fields = item.fields.map((f, j) => {
        const fp = `${p}.fields[${j}]`;
        if (!isRecord(f)) throw new Error(`Expected object at ${fp}`);
        const name = assertKey(f.name, `${fp}.name`);
        if (seenNames.has(name)) throw new Error(`Duplicate field name "${name}" at ${fp}`);
        seenNames.add(name);
        if (f.kind !== "select" && f.kind !== "text" && f.kind !== "textarea" && f.kind !== "checkbox") {
          throw new Error(`Invalid action field kind at ${fp}.kind`);
        }
        if (f.required !== undefined && typeof f.required !== "boolean") {
          throw new Error(`Invalid required flag at ${fp}.required`);
        }
        const { maxLength } = f;
        if (maxLength !== undefined && ((f.kind !== "textarea" && f.kind !== "text") || typeof maxLength !== "number" || !Number.isInteger(maxLength) || maxLength < 1 || maxLength > (f.kind === "text" ? 500 : BLOCK_LIMITS.maxTextarea))) {
          throw new Error(`Invalid maxLength at ${fp}.maxLength`);
        }
        const fieldLabel = assertText(f.label, BLOCK_LIMITS.maxLabel, `${fp}.label`);
        const placeholder = assertOptionalText(f.placeholder, BLOCK_LIMITS.maxLabel, `${fp}.placeholder`);
        const defaultValue = f.kind === "text" || f.kind === "textarea"
          ? assertStartValue(f.defaultValue, f.kind, typeof maxLength === "number" ? maxLength : 500, `${fp}.defaultValue`)
          : assertOptionalText(f.defaultValue, BLOCK_LIMITS.maxLabel, `${fp}.defaultValue`);
        let options: ActionOption[] | undefined;
        if (f.kind === "select") {
          if (!Array.isArray(f.options) || f.options.length === 0) {
            throw new Error(`Select field requires non-empty options at ${fp}.options`);
          }
          if (f.options.length > BLOCK_LIMITS.maxActionOptions) {
            throw new Error(`Too many options at ${fp}.options (max ${BLOCK_LIMITS.maxActionOptions})`);
          }
          const seenValues = new Set<string>();
          options = f.options.map((opt, k) => {
            const op = `${fp}.options[${k}]`;
            if (!isRecord(opt)) throw new Error(`Expected object at ${op}`);
            const value = assertText(opt.value, BLOCK_LIMITS.maxLabel, `${op}.value`);
            if (seenValues.has(value)) throw new Error(`Duplicate option value "${value}" at ${op}`);
            seenValues.add(value);
            return { value, label: assertText(opt.label, BLOCK_LIMITS.maxLabel, `${op}.label`) };
          });
          if (defaultValue !== undefined && !seenValues.has(defaultValue)) {
            throw new Error(`defaultValue "${defaultValue}" not in options at ${fp}`);
          }
        } else if (f.options !== undefined) {
          throw new Error(`Only select fields may define options at ${fp}`);
        }
        let assist: ActionFieldAssist | undefined;
        if (f.assist !== undefined) {
          if (f.kind !== "textarea" && f.kind !== "text") {
            throw new Error(`Only text or textarea fields may define assist at ${fp}.assist`);
          }
          if (!isRecord(f.assist)) throw new Error(`Expected object at ${fp}.assist`);
          if (f.assist.format !== undefined && typeof f.assist.format !== "boolean") {
            throw new Error(`Invalid format flag at ${fp}.assist.format`);
          }
          assist = {
            pack: assertKey(f.assist.pack, `${fp}.assist.pack`),
            action: assertKey(f.assist.action, `${fp}.assist.action`),
            ...(f.assist.format !== undefined ? { format: f.assist.format } : {}),
          };
        }
        return {
          name,
          label: fieldLabel,
          kind: f.kind,
          ...(options ? { options } : {}),
          ...(typeof maxLength === "number" ? { maxLength } : {}),
          ...(f.required !== undefined ? { required: f.required } : {}),
          ...(placeholder !== undefined ? { placeholder } : {}),
          ...(defaultValue !== undefined ? { defaultValue } : {}),
          ...(assist ? { assist } : {}),
        };
      });
    }
    let bulk: BulkActionSpec | undefined;
    if (item.bulk !== undefined) {
      if (!isRecord(item.bulk)) throw new Error(`Expected object at ${p}.bulk`);
      const paramName = assertKey(item.bulk.paramName, `${p}.bulk.paramName`);
      let maxItems: number | undefined;
      if (item.bulk.maxItems !== undefined) {
        if (
          typeof item.bulk.maxItems !== "number" ||
          !Number.isInteger(item.bulk.maxItems) ||
          item.bulk.maxItems < 1 ||
          item.bulk.maxItems > BLOCK_LIMITS.maxBulkItems
        ) {
          throw new Error(`Invalid maxItems at ${p}.bulk.maxItems (1-${BLOCK_LIMITS.maxBulkItems})`);
        }
        maxItems = item.bulk.maxItems;
      }
      const itemLabel = assertOptionalText(item.bulk.itemLabel, BLOCK_LIMITS.maxLabel, `${p}.bulk.itemLabel`);
      bulk = {
        paramName,
        ...(maxItems !== undefined ? { maxItems } : {}),
        ...(itemLabel !== undefined ? { itemLabel } : {}),
      };
    }
    let target: Record<string, string> | undefined;
    if (item.target !== undefined) {
      if (!isRecord(item.target)) throw new Error(`Expected object at ${p}.target`);
      target = Object.fromEntries(Object.entries(item.target).map(([k, v]) =>
        [assertKey(k, `${p}.target`), assertText(v, BLOCK_LIMITS.maxText, `${p}.target.${k}`, true)]));
    }
    return {
      id,
      op: item.op,
      label,
      question,
      writeKind: item.writeKind,
      version,
      ...(tone !== undefined ? { tone } : {}),
      ...(fields ? { fields } : {}),
      ...(bulk ? { bulk } : {}),
      ...(target ? { target } : {}),
    };
  });
}
