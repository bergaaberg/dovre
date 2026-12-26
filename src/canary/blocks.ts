/**
 * Private composable view, record-field, and 1C typed action contract for the canary.
 *
 * Pure, JSON-serializable data only: no HTML, no scripts, no inline styles, and no
 * production PACK_API changes. Renderers project these blocks into Workspace,
 * compact phone views, Terminal, CLI, and JSON.
 */

export type Tone = "neutral" | "ok" | "warn" | "bad" | "accent";

export type FieldValue = {
  label: string;
  value: string;
  tone?: Tone;
  command?: string;
  mono?: boolean;
};

export type ActionOption = { value: string; label: string };

export type ActionField = {
  name: string;
  label: string;
  kind: "select" | "text" | "checkbox";
  options?: ActionOption[];
  required?: boolean;
  placeholder?: string;
  defaultValue?: string;
};

/**
 * 1C typed action descriptor: pairs a view or record with a confirmed write
 * operation (`mutates: true` in the command schema). Never renders raw forms or
 * executes on GET — the host renders a confirmation card and posts to `/act`.
 */
export type ActionDescriptor = {
  id: string;
  op: string;
  label: string;
  question: string;
  writeKind: string;
  version: string;
  tone?: Tone;
  fields?: ActionField[];
};

export type MetricItem = {
  label: string;
  value: string;
  note?: string;
  tone?: Tone;
  command?: string;
};

export type MetricsBlock = {
  kind: "metrics";
  title?: string;
  items: MetricItem[];
};

export type BarSegment = {
  label: string;
  value: number;
  tone?: Tone;
  command?: string;
};

export type BarBlock = {
  kind: "bar";
  title?: string;
  segments: BarSegment[];
};

export type TableColumn = {
  key: string;
  label: string;
  align?: "left" | "right";
  priority?: "primary" | "secondary";
};

export type TableRow = {
  id: string;
  command?: string;
  cells: Record<string, string>;
  tones?: Record<string, Tone>;
  summary?: string;
};

export type TableBlock = {
  kind: "table";
  title?: string;
  columns: TableColumn[];
  rows: TableRow[];
  empty?: string;
};

export type PropertiesBlock = {
  kind: "properties";
  title?: string;
  fields: FieldValue[];
};

export type ColumnCard = {
  id: string;
  title: string;
  note?: string;
  tone?: Tone;
  command?: string;
  meta?: string[];
};

export type ColumnGroup = {
  title: string;
  items: ColumnCard[];
  empty?: string;
};

export type ColumnsBlock = {
  kind: "columns";
  title?: string;
  columns: ColumnGroup[];
};

export type LeafBlock =
  | MetricsBlock
  | BarBlock
  | TableBlock
  | PropertiesBlock
  | ColumnsBlock;

export type SectionBlock = {
  kind: "section";
  title: string;
  note?: string;
  blocks: LeafBlock[];
};

export type Block = LeafBlock | SectionBlock;

export type PackPage = {
  blocks: Block[];
  actions?: ActionDescriptor[];
};

export const BLOCK_LIMITS = {
  maxBlocks: 24,
  maxSectionBlocks: 8,
  maxMetrics: 12,
  maxBarSegments: 8,
  maxTableColumns: 10,
  maxTableRows: 200,
  maxProperties: 32,
  maxColumns: 8,
  maxColumnItems: 200,
  maxMetaItems: 6,
  maxActions: 8,
  maxActionFields: 8,
  maxActionOptions: 20,
  maxLabel: 120,
  maxText: 500,
  maxQuestion: 300,
  maxCommand: 250,
} as const;

export type BlockValidationOptions = {
  knownCommands?: ReadonlySet<string>;
  isValidCommand?: (cmd: string) => boolean;
};

const TONES = new Set<string>(["neutral", "ok", "warn", "bad", "accent"]);
const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,63}$/;
const KEY_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const WRITE_KIND_RE = /^[a-z][a-z0-9._-]{0,63}$/;
const COMMAND_RE = /^[a-zA-Z0-9-]+(?: [a-zA-Z0-9-]+)*(?: --[a-z][a-z0-9-]* [a-zA-Z0-9-]+)*$/;
const CONTROL_BIDI_RE = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;
const HTML_TAG_RE = /<\/?[a-zA-Z!][^>]*>/;
const INLINE_STYLE_RE = /\bstyle\s*=/i;
const BAD_SCHEME_RE = /\b(?:javascript|data|vbscript)\s*:/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertText(value: unknown, max: number, path: string, allowEmpty = false): string {
  if (typeof value !== "string") throw new Error(`Invalid text at ${path}`);
  if (!allowEmpty && value.trim().length === 0) throw new Error(`Empty text at ${path}`);
  if (value.length > max) throw new Error(`Text too long at ${path} (max ${max})`);
  if (CONTROL_BIDI_RE.test(value)) throw new Error(`Control character rejected at ${path}`);
  if (HTML_TAG_RE.test(value)) throw new Error(`HTML markup rejected at ${path}`);
  if (INLINE_STYLE_RE.test(value)) throw new Error(`Inline style rejected at ${path}`);
  if (BAD_SCHEME_RE.test(value)) throw new Error(`Unsafe URL scheme rejected at ${path}`);
  return value;
}

function assertOptionalText(value: unknown, max: number, path: string): string | undefined {
  if (value === undefined) return undefined;
  return assertText(value, max, path, false);
}

function assertId(value: unknown, path: string): string {
  if (typeof value !== "string" || !ID_RE.test(value)) throw new Error(`Invalid id at ${path}`);
  return value;
}

function assertKey(value: unknown, path: string): string {
  if (typeof value !== "string" || !KEY_RE.test(value)) throw new Error(`Invalid key at ${path}`);
  return value;
}

function assertTone(value: unknown, path: string): Tone | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !TONES.has(value)) throw new Error(`Invalid tone at ${path}`);
  return value as Tone;
}

function assertCommand(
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
    return {
      label: assertText(item.label, BLOCK_LIMITS.maxLabel, `${p}.label`),
      value: assertText(item.value, BLOCK_LIMITS.maxText, `${p}.value`, true),
      ...(item.tone !== undefined ? { tone: assertTone(item.tone, `${p}.tone`) } : {}),
      ...(item.command !== undefined ? { command: assertCommand(item.command, `${p}.command`, opts) } : {}),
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
        if (f.kind !== "select" && f.kind !== "text" && f.kind !== "checkbox") {
          throw new Error(`Invalid action field kind at ${fp}.kind`);
        }
        if (f.required !== undefined && typeof f.required !== "boolean") {
          throw new Error(`Invalid required flag at ${fp}.required`);
        }
        const fieldLabel = assertText(f.label, BLOCK_LIMITS.maxLabel, `${fp}.label`);
        const placeholder = assertOptionalText(f.placeholder, BLOCK_LIMITS.maxLabel, `${fp}.placeholder`);
        const defaultValue = assertOptionalText(f.defaultValue, BLOCK_LIMITS.maxLabel, `${fp}.defaultValue`);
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
        return {
          name,
          label: fieldLabel,
          kind: f.kind,
          ...(options ? { options } : {}),
          ...(f.required !== undefined ? { required: f.required } : {}),
          ...(placeholder !== undefined ? { placeholder } : {}),
          ...(defaultValue !== undefined ? { defaultValue } : {}),
        };
      });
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
    };
  });
}

function validateLeafBlock(
  block: unknown,
  path: string,
  opts?: BlockValidationOptions,
): LeafBlock {
  if (!isRecord(block)) throw new Error(`Expected object at ${path}`);
  const title = assertOptionalText(block.title, BLOCK_LIMITS.maxLabel, `${path}.title`);
  switch (block.kind) {
    case "metrics": {
      if (!Array.isArray(block.items) || block.items.length > BLOCK_LIMITS.maxMetrics) {
        throw new Error(`Invalid metrics items at ${path}.items`);
      }
      const items: MetricItem[] = block.items.map((item, i) => {
        const ip = `${path}.items[${i}]`;
        if (!isRecord(item)) throw new Error(`Expected object at ${ip}`);
        return {
          label: assertText(item.label, BLOCK_LIMITS.maxLabel, `${ip}.label`),
          value: assertText(item.value, BLOCK_LIMITS.maxLabel, `${ip}.value`),
          ...(item.note !== undefined ? { note: assertText(item.note, BLOCK_LIMITS.maxText, `${ip}.note`) } : {}),
          ...(item.tone !== undefined ? { tone: assertTone(item.tone, `${ip}.tone`) } : {}),
          ...(item.command !== undefined ? { command: assertCommand(item.command, `${ip}.command`, opts) } : {}),
        };
      });
      return { kind: "metrics", ...(title !== undefined ? { title } : {}), items };
    }
    case "bar": {
      if (!Array.isArray(block.segments) || block.segments.length > BLOCK_LIMITS.maxBarSegments) {
        throw new Error(`Invalid bar segments at ${path}.segments`);
      }
      const segments: BarSegment[] = block.segments.map((seg, i) => {
        const sp = `${path}.segments[${i}]`;
        if (!isRecord(seg)) throw new Error(`Expected object at ${sp}`);
        if (typeof seg.value !== "number" || !Number.isFinite(seg.value) || seg.value < 0) {
          throw new Error(`Bar segment value must be a non-negative finite number at ${sp}.value`);
        }
        return {
          label: assertText(seg.label, BLOCK_LIMITS.maxLabel, `${sp}.label`),
          value: seg.value,
          ...(seg.tone !== undefined ? { tone: assertTone(seg.tone, `${sp}.tone`) } : {}),
          ...(seg.command !== undefined ? { command: assertCommand(seg.command, `${sp}.command`, opts) } : {}),
        };
      });
      return { kind: "bar", ...(title !== undefined ? { title } : {}), segments };
    }
    case "table": {
      if (!Array.isArray(block.columns) || block.columns.length === 0 || block.columns.length > BLOCK_LIMITS.maxTableColumns) {
        throw new Error(`Invalid table columns at ${path}.columns`);
      }
      const colKeys = new Set<string>();
      const columns: TableColumn[] = block.columns.map((col, i) => {
        const cp = `${path}.columns[${i}]`;
        if (!isRecord(col)) throw new Error(`Expected object at ${cp}`);
        const key = assertKey(col.key, `${cp}.key`);
        if (colKeys.has(key)) throw new Error(`Duplicate column key "${key}" at ${cp}`);
        colKeys.add(key);
        if (col.align !== undefined && col.align !== "left" && col.align !== "right") {
          throw new Error(`Invalid column align at ${cp}.align`);
        }
        if (col.priority !== undefined && col.priority !== "primary" && col.priority !== "secondary") {
          throw new Error(`Invalid column priority at ${cp}.priority`);
        }
        return {
          key,
          label: assertText(col.label, BLOCK_LIMITS.maxLabel, `${cp}.label`),
          ...(col.align !== undefined ? { align: col.align } : {}),
          ...(col.priority !== undefined ? { priority: col.priority } : {}),
        };
      });
      if (!Array.isArray(block.rows) || block.rows.length > BLOCK_LIMITS.maxTableRows) {
        throw new Error(`Invalid table rows at ${path}.rows`);
      }
      const seenRows = new Set<string>();
      const rows: TableRow[] = block.rows.map((row, i) => {
        const rp = `${path}.rows[${i}]`;
        if (!isRecord(row)) throw new Error(`Expected object at ${rp}`);
        const id = assertId(row.id, `${rp}.id`);
        if (seenRows.has(id)) throw new Error(`Duplicate row id "${id}" at ${rp}`);
        seenRows.add(id);
        if (!isRecord(row.cells)) throw new Error(`Expected object at ${rp}.cells`);
        const cells: Record<string, string> = {};
        for (const [k, v] of Object.entries(row.cells)) {
          if (!colKeys.has(k)) throw new Error(`Unknown table cell key "${k}" at ${rp}.cells`);
          cells[k] = assertText(v, BLOCK_LIMITS.maxText, `${rp}.cells.${k}`, true);
        }
        let tones: Record<string, Tone> | undefined;
        if (row.tones !== undefined) {
          if (!isRecord(row.tones)) throw new Error(`Expected object at ${rp}.tones`);
          tones = {};
          for (const [k, v] of Object.entries(row.tones)) {
            if (!colKeys.has(k)) throw new Error(`Unknown table tone key "${k}" at ${rp}.tones`);
            tones[k] = assertTone(v, `${rp}.tones.${k}`)!;
          }
        }
        return {
          id,
          ...(row.command !== undefined ? { command: assertCommand(row.command, `${rp}.command`, opts) } : {}),
          cells,
          ...(tones ? { tones } : {}),
          ...(row.summary !== undefined ? { summary: assertText(row.summary, BLOCK_LIMITS.maxText, `${rp}.summary`) } : {}),
        };
      });
      const empty = assertOptionalText(block.empty, BLOCK_LIMITS.maxText, `${path}.empty`);
      return {
        kind: "table",
        ...(title !== undefined ? { title } : {}),
        columns,
        rows,
        ...(empty !== undefined ? { empty } : {}),
      };
    }
    case "properties": {
      return {
        kind: "properties",
        ...(title !== undefined ? { title } : {}),
        fields: validateFields(block.fields, opts, `${path}.fields`),
      };
    }
    case "columns": {
      if (!Array.isArray(block.columns) || block.columns.length === 0 || block.columns.length > BLOCK_LIMITS.maxColumns) {
        throw new Error(`Invalid columns block at ${path}.columns`);
      }
      const seenItems = new Set<string>();
      const columns: ColumnGroup[] = block.columns.map((group, i) => {
        const gp = `${path}.columns[${i}]`;
        if (!isRecord(group)) throw new Error(`Expected object at ${gp}`);
        if (!Array.isArray(group.items) || group.items.length > BLOCK_LIMITS.maxColumnItems) {
          throw new Error(`Invalid column items at ${gp}.items`);
        }
        const items: ColumnCard[] = group.items.map((item, j) => {
          const ip = `${gp}.items[${j}]`;
          if (!isRecord(item)) throw new Error(`Expected object at ${ip}`);
          const id = assertId(item.id, `${ip}.id`);
          if (seenItems.has(id)) throw new Error(`Duplicate column card id "${id}" at ${ip}`);
          seenItems.add(id);
          let meta: string[] | undefined;
          if (item.meta !== undefined) {
            if (!Array.isArray(item.meta) || item.meta.length > BLOCK_LIMITS.maxMetaItems) {
              throw new Error(`Invalid meta list at ${ip}.meta`);
            }
            meta = item.meta.map((m, k) => assertText(m, BLOCK_LIMITS.maxLabel, `${ip}.meta[${k}]`));
          }
          return {
            id,
            title: assertText(item.title, BLOCK_LIMITS.maxLabel, `${ip}.title`),
            ...(item.note !== undefined ? { note: assertText(item.note, BLOCK_LIMITS.maxText, `${ip}.note`) } : {}),
            ...(item.tone !== undefined ? { tone: assertTone(item.tone, `${ip}.tone`) } : {}),
            ...(item.command !== undefined ? { command: assertCommand(item.command, `${ip}.command`, opts) } : {}),
            ...(meta ? { meta } : {}),
          };
        });
        const empty = assertOptionalText(group.empty, BLOCK_LIMITS.maxText, `${gp}.empty`);
        return {
          title: assertText(group.title, BLOCK_LIMITS.maxLabel, `${gp}.title`),
          items,
          ...(empty !== undefined ? { empty } : {}),
        };
      });
      return { kind: "columns", ...(title !== undefined ? { title } : {}), columns };
    }
    case "section":
      throw new Error(`Nested section block rejected at ${path}`);
    default:
      throw new Error(`Unknown block kind "${String(block.kind)}" at ${path}`);
  }
}

export function validateBlocks(
  blocks: unknown,
  opts?: BlockValidationOptions,
  path = "blocks",
): Block[] {
  if (!Array.isArray(blocks)) throw new Error(`Expected array at ${path}`);
  if (blocks.length > BLOCK_LIMITS.maxBlocks) {
    throw new Error(`Too many blocks at ${path} (max ${BLOCK_LIMITS.maxBlocks})`);
  }
  return blocks.map((block, i) => {
    const bp = `${path}[${i}]`;
    if (!isRecord(block)) throw new Error(`Expected object at ${bp}`);
    if (block.kind === "section") {
      if (!Array.isArray(block.blocks) || block.blocks.length > BLOCK_LIMITS.maxSectionBlocks) {
        throw new Error(`Invalid section blocks at ${bp}.blocks`);
      }
      const note = assertOptionalText(block.note, BLOCK_LIMITS.maxText, `${bp}.note`);
      return {
        kind: "section",
        title: assertText(block.title, BLOCK_LIMITS.maxLabel, `${bp}.title`),
        ...(note !== undefined ? { note } : {}),
        blocks: block.blocks.map((child, j) => validateLeafBlock(child, `${bp}.blocks[${j}]`, opts)),
      };
    }
    return validateLeafBlock(block, bp, opts);
  });
}

function rowText(col: TableColumn[], row: TableRow): string {
  if (row.summary) return row.summary;
  const primary = col.filter((c) => c.priority !== "secondary");
  const chosen = primary.length > 0 ? primary : col;
  return chosen
    .map((c) => row.cells[c.key])
    .filter((v): v is string => !!v)
    .join(" · ");
}

function leafToText(block: LeafBlock, out: string[]): void {
  switch (block.kind) {
    case "metrics":
      if (block.title) out.push(block.title.toUpperCase());
      for (const item of block.items) {
        out.push(`  ${item.label}: ${item.value}${item.note ? ` (${item.note})` : ""}`);
        if (item.command) out.push(`    → ${item.command}`);
      }
      return;
    case "bar": {
      if (block.title) out.push(block.title.toUpperCase());
      const total = block.segments.reduce((s, seg) => s + seg.value, 0);
      for (const seg of block.segments) {
        const pct = total > 0 ? ` (${Math.round((seg.value / total) * 100)}%)` : "";
        out.push(`  ${seg.label}: ${seg.value}${pct}`);
        if (seg.command) out.push(`    → ${seg.command}`);
      }
      return;
    }
    case "table":
      if (block.title) out.push(block.title.toUpperCase());
      if (block.rows.length === 0) {
        out.push(`  ${block.empty ?? "No items."}`);
        return;
      }
      for (const row of block.rows) {
        out.push(`  ${rowText(block.columns, row)}`);
        if (row.command) out.push(`    → ${row.command}`);
      }
      return;
    case "properties":
      if (block.title) out.push(block.title.toUpperCase());
      for (const f of block.fields) {
        out.push(`  ${f.label}: ${f.value}`);
        if (f.command) out.push(`    → ${f.command}`);
      }
      return;
    case "columns":
      if (block.title) out.push(block.title.toUpperCase());
      for (const group of block.columns) {
        out.push(`  ${group.title} (${group.items.length})`);
        if (group.items.length === 0) {
          out.push(`    ${group.empty ?? "Empty"}`);
          continue;
        }
        for (const item of group.items) {
          const tail = [item.note, ...(item.meta ?? [])].filter(Boolean).join(" · ");
          out.push(`    ${item.title}${tail ? ` · ${tail}` : ""}`);
          if (item.command) out.push(`      → ${item.command}`);
        }
      }
      return;
  }
}

/** Deterministic reading-order text representation for compact screens, Terminal, and CLI. */
export function blocksToText(blocks: readonly Block[]): string[] {
  const out: string[] = [];
  for (const block of blocks) {
    if (out.length > 0) out.push("");
    if (block.kind === "section") {
      out.push(block.title.toUpperCase());
      if (block.note) out.push(`  ${block.note}`);
      for (const child of block.blocks) leafToText(child, out);
    } else {
      leafToText(block, out);
    }
  }
  return out;
}

export type BlockSection = {
  title: string;
  rows: { title: string; note: string; command?: string }[];
};

function leafToSections(block: LeafBlock): BlockSection[] {
  switch (block.kind) {
    case "metrics":
      return [{
        title: block.title ?? "Metrics",
        rows: block.items.map((item) => ({
          title: `${item.label}: ${item.value}`,
          note: item.note ?? "",
          ...(item.command ? { command: item.command } : {}),
        })),
      }];
    case "bar": {
      const total = block.segments.reduce((s, seg) => s + seg.value, 0);
      return [{
        title: block.title ?? "Distribution",
        rows: block.segments.map((seg) => ({
          title: seg.label,
          note: total > 0 ? `${seg.value} (${Math.round((seg.value / total) * 100)}%)` : String(seg.value),
          ...(seg.command ? { command: seg.command } : {}),
        })),
      }];
    }
    case "table":
      return [{
        title: block.title ?? "Items",
        rows: block.rows.length > 0
          ? block.rows.map((row) => {
              const primary = block.columns.find((c) => c.priority !== "secondary") ?? block.columns[0];
              const secondary = block.columns.filter((c) => c !== primary);
              return {
                title: row.cells[primary.key] || row.id,
                note: row.summary ?? secondary.map((c) => row.cells[c.key]).filter(Boolean).join(" · "),
                ...(row.command ? { command: row.command } : {}),
              };
            })
          : [{ title: block.empty ?? "No items.", note: "" }],
      }];
    case "properties":
      return [{
        title: block.title ?? "Details",
        rows: block.fields.map((f) => ({
          title: f.label,
          note: f.value,
          ...(f.command ? { command: f.command } : {}),
        })),
      }];
    case "columns":
      return block.columns.map((group) => ({
        title: group.title,
        rows: group.items.length > 0
          ? group.items.map((item) => ({
              title: item.title,
              note: [item.note, ...(item.meta ?? [])].filter(Boolean).join(" · "),
              ...(item.command ? { command: item.command } : {}),
            }))
          : [{ title: group.empty ?? "Empty", note: "" }],
      }));
  }
}

/** Fallback projection into legacy Section[] so existing renderers stay compatible before #644. */
export function blocksToSections(blocks: readonly Block[]): BlockSection[] {
  return blocks.flatMap((block) =>
    block.kind === "section"
      ? block.blocks.flatMap((child) => leafToSections(child))
      : leafToSections(block),
  );
}

/**
 * Two distinctly structured reference fixtures exercising every block kind,
 * record property inspector, and 1C typed action descriptor.
 */
export function composableFixtures() {
  const reviewEntries = [
    {
      id: "web-415",
      title: "Add pagination to search results",
      note: "northwind/web #415 · Failing",
      group: "Review requested",
      detail: "Head a81f3c2d9e04 · +142 -38",
      detailNote: "Review",
      properties: [
        { label: "Repository", value: "northwind/web", mono: true },
        { label: "Author", value: "ingrid" },
        { label: "Branch", value: "feat/search-paging", mono: true },
        { label: "Checks", value: "Failing (1 of 4)", tone: "bad" as const },
        { label: "Diff", value: "+142 -38", mono: true },
        { label: "Base", value: "main", mono: true },
      ],
      actions: [
        {
          id: "review-in-rex",
          op: "agents.review",
          label: "Review in Rex",
          question: "Open a read-only review of northwind/web #415 at a81f3c2d9e04?",
          writeKind: "agents.rex",
          version: "a81f3c2d9e04",
          tone: "accent" as const,
          fields: [
            {
              name: "agent",
              label: "Agent",
              kind: "select" as const,
              defaultValue: "claude",
              options: [
                { value: "claude", label: "Claude" },
                { value: "codex", label: "Codex" },
                { value: "agy", label: "agy" },
              ],
            },
          ],
        },
        {
          id: "recheck-ci",
          op: "reviews.recheck",
          label: "Re-run failed checks",
          question: "Request a fresh CI run on northwind/web #415?",
          writeKind: "reviews.recheck",
          version: "a81f3c2d9e04",
          tone: "warn" as const,
        },
      ],
    },
    {
      id: "api-108",
      title: "Tighten webhook retry backoff",
      note: "northwind/api #108 · Passing",
      group: "Review requested",
      detail: "Head b19e4d7a02ff · +64 -19",
      detailNote: "Review",
      properties: [
        { label: "Repository", value: "northwind/api", mono: true },
        { label: "Author", value: "mikkel" },
        { label: "Branch", value: "fix/webhook-backoff", mono: true },
        { label: "Checks", value: "Passing (5 of 5)", tone: "ok" as const },
        { label: "Diff", value: "+64 -19", mono: true },
        { label: "Base", value: "main", mono: true },
      ],
      actions: [
        {
          id: "review-in-rex",
          op: "agents.review",
          label: "Review in Rex",
          question: "Open a read-only review of northwind/api #108 at b19e4d7a02ff?",
          writeKind: "agents.rex",
          version: "b19e4d7a02ff",
          tone: "accent" as const,
          fields: [
            {
              name: "agent",
              label: "Agent",
              kind: "select" as const,
              defaultValue: "codex",
              options: [
                { value: "codex", label: "Codex" },
                { value: "claude", label: "Claude" },
                { value: "agy", label: "agy" },
              ],
            },
          ],
        },
      ],
    },
    {
      id: "web-419",
      title: "Update mobile sheet backdrop contrast",
      note: "northwind/web #419 · Pending",
      group: "Yours",
      detail: "Head c7710a29be31 · +18 -6",
      detailNote: "Draft",
      properties: [
        { label: "Repository", value: "northwind/web", mono: true },
        { label: "Author", value: "andreas" },
        { label: "Branch", value: "ui/sheet-contrast", mono: true },
        { label: "Checks", value: "Pending", tone: "warn" as const },
        { label: "Diff", value: "+18 -6", mono: true },
        { label: "Base", value: "dovre-2.0", mono: true },
      ],
    },
  ];

  const reviewsPack = {
    id: "reviews",
    name: "Code reviews",
    icon: "pr" as const,
    layout: "list" as const,
    shortcut: "r",
    about: "Pull requests across repositories with CI metrics and status breakdown.",
    entries: reviewEntries,
    page: {
      blocks: [
        {
          kind: "metrics" as const,
          title: "Overview",
          items: [
            { label: "Open PRs", value: "3" },
            { label: "Needs review", value: "2", tone: "accent" as const },
            { label: "Failing checks", value: "1", tone: "bad" as const, command: "packs reviews show web-415" },
            { label: "Ready to merge", value: "1", tone: "ok" as const, command: "packs reviews show api-108" },
          ],
        },
        {
          kind: "bar" as const,
          title: "Check status",
          segments: [
            { label: "Passing", value: 1, tone: "ok" as const },
            { label: "Failing", value: 1, tone: "bad" as const },
            { label: "Pending", value: 1, tone: "warn" as const },
          ],
        },
        {
          kind: "table" as const,
          title: "Pull requests",
          columns: [
            { key: "title", label: "Title", priority: "primary" as const },
            { key: "repo", label: "Repo", priority: "secondary" as const },
            { key: "author", label: "Author", priority: "secondary" as const },
            { key: "checks", label: "Checks", priority: "primary" as const },
            { key: "diff", label: "Diff", align: "right" as const, priority: "secondary" as const },
          ],
          rows: [
            {
              id: "web-415",
              command: "packs reviews show web-415",
              cells: {
                title: "Add pagination to search results",
                repo: "northwind/web",
                author: "ingrid",
                checks: "Failing",
                diff: "+142 -38",
              },
              tones: { checks: "bad" as const },
              summary: "Add pagination to search results · northwind/web · Failing",
            },
            {
              id: "api-108",
              command: "packs reviews show api-108",
              cells: {
                title: "Tighten webhook retry backoff",
                repo: "northwind/api",
                author: "mikkel",
                checks: "Passing",
                diff: "+64 -19",
              },
              tones: { checks: "ok" as const },
              summary: "Tighten webhook retry backoff · northwind/api · Passing",
            },
            {
              id: "web-419",
              command: "packs reviews show web-419",
              cells: {
                title: "Update mobile sheet backdrop contrast",
                repo: "northwind/web",
                author: "andreas",
                checks: "Pending",
                diff: "+18 -6",
              },
              tones: { checks: "warn" as const },
              summary: "Update mobile sheet backdrop contrast · northwind/web · Pending",
            },
          ],
          empty: "No pull requests waiting for review.",
        },
      ],
    },
  };

  const boardEntries = [
    {
      id: "T-201",
      title: "Fix pagination focus reset",
      note: "northwind/web · Today",
      group: "To do",
      detail: "Return focus to the results heading when changing page.",
      properties: [
        { label: "Status", value: "To do", tone: "neutral" as const },
        { label: "Repo", value: "northwind/web", mono: true },
        { label: "Priority", value: "High", tone: "warn" as const },
        { label: "Due", value: "Today" },
        { label: "Related review", value: "northwind/web #415", command: "packs reviews show web-415" },
      ],
      blocks: [
        {
          kind: "properties" as const,
          title: "Checklist",
          fields: [
            { label: "Repro added", value: "Yes", tone: "ok" as const },
            { label: "Fix verified", value: "Pending", tone: "warn" as const },
          ],
        },
      ],
      actions: [
        {
          id: "start-task",
          op: "board.start",
          label: "Start agent",
          question: "Start an interactive agent on T-201 in northwind/web?",
          writeKind: "agents.rex",
          version: "v1",
          tone: "accent" as const,
          fields: [
            {
              name: "agent",
              label: "Agent",
              kind: "select" as const,
              defaultValue: "claude",
              options: [
                { value: "claude", label: "Claude" },
                { value: "codex", label: "Codex" },
              ],
            },
            {
              name: "branch",
              label: "Branch note",
              kind: "text" as const,
              placeholder: "Optional branch hint",
            },
          ],
        },
        {
          id: "mark-done",
          op: "board.done",
          label: "Mark done",
          question: "Mark T-201 as done?",
          writeKind: "board.update",
          version: "v1",
          tone: "ok" as const,
        },
      ],
    },
    {
      id: "T-202",
      title: "Roll out retry metrics",
      note: "northwind/api · Tomorrow",
      group: "In progress",
      detail: "Expose backoff retry counts per webhook destination.",
      properties: [
        { label: "Status", value: "In progress", tone: "accent" as const },
        { label: "Repo", value: "northwind/api", mono: true },
        { label: "Priority", value: "Normal" },
        { label: "Due", value: "Tomorrow" },
        { label: "Related review", value: "northwind/api #108", command: "packs reviews show api-108" },
      ],
    },
    {
      id: "T-203",
      title: "Rotate staging webhook secret",
      note: "northwind/api · Blocked",
      group: "Blocked",
      detail: "Waiting for provider key window before updating secrets.",
      properties: [
        { label: "Status", value: "Blocked", tone: "bad" as const },
        { label: "Repo", value: "northwind/api", mono: true },
        { label: "Priority", value: "High", tone: "bad" as const },
        { label: "Due", value: "This week" },
      ],
    },
    {
      id: "T-200",
      title: "Audit mobile bottom bar targets",
      note: "northwind/web · Yesterday",
      group: "Done",
      detail: "All navigation actions meet 44 px touch targets.",
      properties: [
        { label: "Status", value: "Done", tone: "ok" as const },
        { label: "Repo", value: "northwind/web", mono: true },
        { label: "Priority", value: "Normal" },
        { label: "Due", value: "Yesterday" },
      ],
    },
  ];

  const boardPack = {
    id: "board",
    name: "Sprint board",
    icon: "tasks" as const,
    layout: "board" as const,
    shortcut: "b",
    about: "Column board paired with record properties and confirmed actions.",
    entries: boardEntries,
    page: {
      blocks: [
        {
          kind: "metrics" as const,
          title: "Board status",
          items: [
            { label: "Total", value: "4" },
            { label: "Blocked", value: "1", tone: "bad" as const, command: "packs board show T-203" },
            { label: "Done", value: "1", tone: "ok" as const, command: "packs board show T-200" },
          ],
        },
        {
          kind: "section" as const,
          title: "Active sprint",
          note: "Cards keep a single canonical command across board, inspector, and Terminal.",
          blocks: [
            {
              kind: "columns" as const,
              columns: [
                {
                  title: "To do",
                  items: [
                    {
                      id: "T-201",
                      title: "Fix pagination focus reset",
                      note: "Today",
                      tone: "warn" as const,
                      command: "packs board show T-201",
                      meta: ["northwind/web", "High"],
                    },
                  ],
                },
                {
                  title: "In progress",
                  items: [
                    {
                      id: "T-202",
                      title: "Roll out retry metrics",
                      note: "Tomorrow",
                      tone: "accent" as const,
                      command: "packs board show T-202",
                      meta: ["northwind/api"],
                    },
                  ],
                },
                {
                  title: "Blocked",
                  items: [
                    {
                      id: "T-203",
                      title: "Rotate staging webhook secret",
                      note: "Waiting on provider",
                      tone: "bad" as const,
                      command: "packs board show T-203",
                      meta: ["northwind/api", "High"],
                    },
                  ],
                },
                {
                  title: "Done",
                  items: [
                    {
                      id: "T-200",
                      title: "Audit mobile bottom bar targets",
                      note: "Yesterday",
                      tone: "ok" as const,
                      command: "packs board show T-200",
                      meta: ["northwind/web"],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  };

  return { reviewsPack, boardPack };
}
