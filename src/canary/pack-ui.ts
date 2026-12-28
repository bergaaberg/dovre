/**
 * The builder a pack draws with (`contract.ts`): plain values in, valid blocks out.
 *
 * It takes care of what the validators would refuse, so data from elsewhere never takes a page down:
 * text is made safe and cut to length, ids are made addressable, and a list that's too long is cut and
 * says so. Mistakes in the pack itself, such as an unknown action, still fail. Pure: no clock, no I/O.
 */
import {
  type ActionField,
  BLOCK_LIMITS,
  type Block,
  type ChartVariant,
  type FieldValue,
  type LeafBlock,
  type StreamEntry,
  type StreamRole,
  type StreamStatus,
  type Tone,
} from "./blocks.ts";
import type { ActionUse } from "./contract.ts";
import type { Entry } from "./pack.ts";

/** Leaves something out: `cond && ui.table(…)`. */
export type Falsy = false | null | undefined | "" | 0;
export type Many<T> = readonly (T | Falsy)[];
/** Text, with a tone when it means something. An empty one is left blank. */
export type Cell = string | number | null | undefined | { text: string | number | null | undefined; tone?: Tone };
/** Where something leads: one of the pack's records, by the id it was given. */
export type Opens = { opens?: string | number };

export type Column<T> = {
  label: string;
  value: (item: T) => Cell;
  /** Right-aligned, for numbers. */
  num?: boolean;
  /** A phone can do without it. */
  minor?: boolean;
};

/** `url` leads out of Dovre. One that isn't https is left out, and the value stays. */
export type Fact = { label: string; value: Cell; mono?: boolean; url?: string | null } & Opens;

export type RecordInput = {
  id: string | number;
  title: string;
  note?: string;
  /** The heading it's listed under. */
  group: string;
  facts?: Many<Fact>;
  blocks?: Many<LeafBlock>;
  actions?: Many<ActionUse>;
};

export type ActInput = Partial<Pick<ActionUse, "id" | "question" | "version" | "tone">> & {
  label: string;
  target?: Readonly<Record<string, string | number>>;
  fields?: Many<ActionField>;
};

type FieldInput = { label?: string; required?: boolean; placeholder?: string; value?: string };

const CONTROL_RE = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;
const TAG_RE = /<\/?[a-zA-Z!][^>]*>/;
const L = BLOCK_LIMITS;

function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  // Never half of a surrogate pair.
  return `${text.slice(0, max - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…`;
}

/**
 * One line of text that every block accepts. What looks like markup keeps its words and gets
 * look-alike signs, so a title such as `Fix <Button>` still reads as what it is.
 */
export function plain(value: string | number | null | undefined, max: number = L.maxText): string {
  let text = String(value ?? "").replace(CONTROL_RE, " ").replace(/\s+/g, " ").trim();
  if (TAG_RE.test(text)) text = text.replaceAll("<", "‹").replaceAll(">", "›");
  text = text
    .replace(/\b(javascript|data|vbscript)\s*:/gi, "$1∶")
    .replace(/\b(style)\s*=/gi, "$1＝");
  return cut(text, max);
}

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** An id a command can carry. One that already can is itself; any other gets a hash, so two never meet. */
export function recordId(raw: string | number): string {
  const id = String(raw);
  if (/^[a-zA-Z0-9][a-zA-Z0-9-]{0,63}$/.test(id)) return id;
  const words = id.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return `${words || "id"}-${hash(id)}`;
}

const keep = <T>(items: Many<T> | undefined): T[] => (items ?? []).filter((i): i is T => Boolean(i));

function cell(value: Cell): { text: string; tone?: Tone } {
  const c = typeof value === "object" && value !== null ? value : { text: value };
  return { text: plain(c.text), ...("tone" in c && c.tone ? { tone: c.tone } : {}) };
}

const outside = (url: string | null | undefined) => (url && url.length <= 2000 && URL.canParse(url) && /^https:\/\/[^@/]+(?:[/?#]|$)/i.test(url) ? { url } : {});

/** The first `max`, and a title that says when there were more. */
function limit<T>(heading: string | undefined, items: readonly T[], max: number, last = false): { items: readonly T[]; title?: string } {
  const title = plain(heading, L.maxLabel);
  if (items.length <= max) return { items, ...(title ? { title } : {}) };
  const which = `${last ? "last" : "first"} ${max} of ${items.length}`;
  return {
    items: last ? items.slice(-max) : items.slice(0, max),
    title: title ? `${cut(title, L.maxLabel - which.length - 3)} (${which})` : `The ${which}`,
  };
}

/** `packId` is what its links are for. */
export function createPackUi(packId: string) {
  const link = (id: string | number) => `packs ${packId} show ${recordId(id)}`;
  const opens = (o: Opens) => (o.opens === undefined ? {} : { command: link(o.opens) });
  const label = (text: string | number) => plain(text, L.maxLabel) || "—";
  const labelled = (title: string | undefined) => (plain(title) ? { title: label(title!) } : {});
  const toned = (tone: Tone | undefined) => (tone ? { tone } : {});

  const facts = (title: string | undefined, items: Many<Fact>): LeafBlock & { kind: "properties" } => {
    const kept = limit(title, keep(items), L.maxProperties);
    return {
      kind: "properties",
      ...(kept.title ? { title: kept.title } : {}),
      fields: kept.items.map((f): FieldValue => {
        const { text, tone } = cell(f.value);
        return { label: label(f.label), value: text || "—", ...toned(tone), ...(f.mono ? { mono: true } : {}), ...(f.opens === undefined ? outside(f.url) : opens(f)) };
      }),
    };
  };

  const field = (kind: ActionField["kind"], name: string, f: FieldInput): ActionField => ({
    name,
    kind,
    label: label(f.label ?? name),
    ...(f.required ? { required: true } : {}),
    ...(f.placeholder ? { placeholder: label(f.placeholder) } : {}),
    // Saved back as it is, so it's never cut: a value longer than the field takes is refused.
    ...(f.value ? { defaultValue: kind === "text" || kind === "textarea" ? longText(f.value) : label(f.value) } : {}),
  });

  return {
    /** Text from elsewhere, for the few places the builder doesn't make: `summary`, `badge`, `home`. */
    text: plain,
    /** The command for the pack's own page, and for one of its records. */
    page: `packs ${packId}`,
    link,

    /** One record: a row in the pack's list, and a page of its own. */
    record(r: RecordInput): Omit<Entry, "actions"> & { actions?: ActionUse[] } {
      const actions = keep(r.actions);
      const fields = keep(r.facts);
      const blocks = keep(r.blocks);
      const title = plain(r.title, L.maxLabel) || "Untitled";
      return {
        id: recordId(r.id),
        title,
        note: plain(r.note),
        detail: title,
        group: label(r.group),
        ...(fields.length ? { properties: facts(undefined, fields).fields } : {}),
        ...(blocks.length ? { blocks } : {}),
        ...(actions.length ? { actions } : {}),
      };
    },

    /**
     * Offers the action `name`. `target` is what it acts on. `version` is what the person saw, so a
     * page left open is refused once the thing has changed.
     */
    act(name: string, a: ActInput): ActionUse {
      const fields = keep(a.fields);
      return {
        do: name,
        id: recordId(a.id ?? name),
        label: label(a.label),
        question: plain(a.question, L.maxQuestion) || `${label(a.label)}?`,
        version: label(a.version ?? "1"),
        ...toned(a.tone),
        ...(fields.length ? { fields } : {}),
        ...(a.target ? { target: Object.fromEntries(Object.entries(a.target).map(([k, v]) => [k, String(v)])) } : {}),
      };
    },

    /** What an action asks for. */
    field: {
      text: (name: string, f: FieldInput & { max?: number } = {}): ActionField => ({ ...field("text", name, f), ...(f.max ? { maxLength: f.max } : {}) }),
      area: (name: string, f: FieldInput & { max?: number } = {}): ActionField => ({ ...field("textarea", name, f), ...(f.max ? { maxLength: f.max } : {}) }),
      check: (name: string, f: FieldInput = {}): ActionField => field("checkbox", name, f),
      /** `options` maps each value to its label. */
      pick: (name: string, options: Readonly<Record<string, string>>, f: FieldInput = {}): ActionField => ({
        ...field("select", name, f),
        options: Object.entries(options).map(([value, text]) => ({ value, label: label(text) })),
      }),
    },

    /** One row an item. The first column that isn't `minor` is the one that links. */
    table<T>(t: {
      title?: string;
      items: readonly T[];
      id: (item: T) => string | number;
      columns: Many<Column<T>>;
      /** The record a row opens. */
      opens?: (item: T) => string | number | undefined;
      empty?: string;
    }): LeafBlock {
      const columns = keep(t.columns);
      const kept = limit(t.title, t.items, L.maxTableRows);
      return {
        kind: "table",
        ...(kept.title ? { title: kept.title } : {}),
        columns: columns.map((c, i) => ({
          key: `c${i}`,
          label: label(c.label),
          ...(c.num ? { align: "right" as const } : {}),
          priority: c.minor ? ("secondary" as const) : ("primary" as const),
        })),
        rows: kept.items.map((item) => {
          const cells = columns.map((c) => cell(c.value(item)));
          return {
            id: recordId(t.id(item)),
            cells: Object.fromEntries(cells.map((c, i) => [`c${i}`, c.text])),
            tones: Object.fromEntries(cells.flatMap((c, i) => (c.tone ? [[`c${i}`, c.tone]] : []))),
            ...opens({ opens: t.opens?.(item) }),
          };
        }),
        empty: plain(t.empty) || "None.",
      };
    },

    /** Names and values. */
    facts: facts as (title: string | undefined, items: Many<Fact>) => LeafBlock,

    /** Big numbers. */
    metrics(title: string | undefined, items: Many<{ label: string; value: Cell; note?: string } & Opens>): LeafBlock {
      const kept = limit(title, keep(items), L.maxMetrics);
      return {
        kind: "metrics",
        ...(kept.title ? { title: kept.title } : {}),
        items: kept.items.map((m) => {
          const { text, tone } = cell(m.value);
          return { label: label(m.label), value: label(text), ...toned(tone), ...(plain(m.note) ? { note: plain(m.note) } : {}), ...opens(m) };
        }),
      };
    },

    /** Shares of a whole. */
    bar(title: string | undefined, items: Many<{ label: string; value: number; tone?: Tone } & Opens>): LeafBlock {
      const kept = limit(title, keep(items), L.maxBarSegments);
      return {
        kind: "bar",
        ...(kept.title ? { title: kept.title } : {}),
        segments: kept.items.map((s) => ({ label: label(s.label), value: s.value, ...toned(s.tone), ...opens(s) })),
      };
    },

    /** Values over time, oldest first. Undefined with fewer than two points, as that shows nothing. */
    chart<T>(c: {
      title?: string;
      as?: ChartVariant;
      items: readonly T[];
      label: (item: T) => string;
      series: readonly { label: string; value: (item: T) => number; tone?: Tone }[];
      unit?: string;
    }): LeafBlock | undefined {
      if (c.items.length < 2) return undefined;
      const kept = limit(c.title, c.items, L.maxChartPoints, true);
      return {
        kind: "chart",
        variant: c.as ?? "columns",
        ...(kept.title ? { title: kept.title } : {}),
        labels: kept.items.map((i) => label(c.label(i))),
        series: c.series.map((s) => ({ label: label(s.label), values: kept.items.map((i) => s.value(i)), ...toned(s.tone) })),
        ...(plain(c.unit) ? { unit: plain(c.unit, 24) } : {}),
      };
    },

    /** Columns of cards. An item belongs in one column. */
    board<T>(b: {
      title?: string;
      columns: readonly { title: string; items: readonly T[]; empty?: string }[];
      id: (item: T) => string | number;
      card: (item: T) => { title: string; note?: string; tone?: Tone; meta?: Many<string> } & Opens;
    }): LeafBlock {
      return {
        kind: "columns",
        ...labelled(b.title),
        columns: b.columns.map((column) => {
          const kept = limit(column.title, column.items, L.maxColumnItems);
          return {
            title: kept.title ?? "—",
            items: kept.items.map((item) => {
              const c = b.card(item);
              const meta = keep(c.meta).map((m) => label(m)).slice(0, L.maxMetaItems);
              return {
                id: recordId(b.id(item)),
                title: plain(c.title, L.maxLabel) || "Untitled",
                ...(plain(c.note) ? { note: plain(c.note) } : {}),
                ...toned(c.tone),
                ...opens(c),
                ...(meta.length ? { meta } : {}),
              };
            }),
            empty: plain(column.empty) || "None.",
          };
        }),
      };
    },

    /** Messages, oldest first: `thread` between people, or what an agent or a job said. */
    stream(s: {
      id: string;
      title?: string;
      thread?: boolean;
      status?: StreamStatus;
      items: readonly { id: string | number; role?: StreamRole; from?: string; text: string; when?: string; tone?: Tone }[];
      empty?: string;
    }): LeafBlock {
      const kept = limit(s.title, s.items, L.maxStreamEntries, true);
      const max = s.thread ? L.maxThreadText : L.maxStreamText;
      return {
        kind: "stream",
        id: recordId(s.id),
        ...(kept.title ? { title: kept.title } : {}),
        ...(s.thread ? { variant: "thread" as const } : {}),
        ...(s.status ? { status: s.status } : {}),
        entries: kept.items.map((e): StreamEntry => ({
          id: recordId(e.id),
          role: e.role ?? "user",
          text: cut(longText(e.text), max),
          ...(e.from ? { label: label(e.from) } : {}),
          ...(e.when ? { timestamp: label(e.when) } : {}),
          ...toned(e.tone),
        })),
        empty: plain(s.empty) || "Nothing yet.",
      };
    },

    /** Longer text with Markdown's formatting. Undefined when there's none. */
    markdown(id: string, text: string | null | undefined, title?: string): LeafBlock | undefined {
      const body = longText(text ?? "");
      if (!body.trim()) return undefined;
      return { kind: "surface", mount: "markdown", id: recordId(id), ...labelled(title), fallback: cut(body, L.maxSurfaceFallback) };
    },

    /** Blocks under one heading. */
    section(title: string, blocks: Many<LeafBlock>, note?: string): Block {
      return { kind: "section", title: label(title), ...(plain(note) ? { note: plain(note) } : {}), blocks: keep(blocks) };
    },

    /** A page, leaving out what isn't there. */
    blocks: (items: Many<Block>): Block[] => keep(items),
  };
}

/** Text that may have lines, without what no block takes. */
function longText(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "");
}

export type PackUi = ReturnType<typeof createPackUi>;
