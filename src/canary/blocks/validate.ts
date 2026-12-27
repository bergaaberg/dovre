import {
  BLOCK_LIMITS,
  type BarSegment,
  type Block,
  type BlockValidationOptions,
  type ChartSeries,
  type ColumnCard,
  type ColumnGroup,
  type LeafBlock,
  type MetricItem,
  type TabItem,
  type TableColumn,
  type TableRow,
  type Tone,
} from "./types.ts";
import {
  assertCommand,
  assertId,
  assertKey,
  assertOptionalText,
  assertText,
  assertTone,
  isRecord,
  validateFields,
} from "./validate-actions.ts";
import { validateStreamBlock } from "./validate-stream.ts";
import { validateSurfaceBlock } from "./validate-surface.ts";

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
    case "chart": {
      if (block.variant !== "sparkline" && block.variant !== "columns" && block.variant !== "stacked") {
        throw new Error(`Invalid chart variant at ${path}.variant`);
      }
      if (!Array.isArray(block.labels) || block.labels.length === 0 || block.labels.length > BLOCK_LIMITS.maxChartPoints) {
        throw new Error(`Invalid chart labels at ${path}.labels`);
      }
      const labels = block.labels.map((lbl, i) => assertText(lbl, BLOCK_LIMITS.maxLabel, `${path}.labels[${i}]`));
      if (!Array.isArray(block.series) || block.series.length === 0 || block.series.length > BLOCK_LIMITS.maxChartSeries) {
        throw new Error(`Invalid chart series at ${path}.series`);
      }
      const series: ChartSeries[] = block.series.map((s, i) => {
        const sp = `${path}.series[${i}]`;
        if (!isRecord(s)) throw new Error(`Expected object at ${sp}`);
        if (!Array.isArray(s.values) || s.values.length !== labels.length) {
          throw new Error(`Chart series length must match labels at ${sp}.values`);
        }
        const values = s.values.map((v, j) => {
          if (typeof v !== "number" || !Number.isFinite(v)) {
            throw new Error(`Chart value must be finite at ${sp}.values[${j}]`);
          }
          if ((block.variant === "columns" || block.variant === "stacked") && v < 0) {
            throw new Error(`Chart value must be non-negative for ${block.variant} at ${sp}.values[${j}]`);
          }
          return v;
        });
        return {
          label: assertText(s.label, BLOCK_LIMITS.maxLabel, `${sp}.label`),
          values,
          ...(s.tone !== undefined ? { tone: assertTone(s.tone, `${sp}.tone`) } : {}),
        };
      });
      const unit = assertOptionalText(block.unit, 24, `${path}.unit`);
      return {
        kind: "chart",
        variant: block.variant,
        ...(title !== undefined ? { title } : {}),
        labels,
        series,
        ...(unit !== undefined ? { unit } : {}),
      };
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
    case "stream":
      return validateStreamBlock(block, path);
    case "surface":
      return validateSurfaceBlock(block, path, opts);
    case "tabs": {
      if (!Array.isArray(block.items) || block.items.length === 0 || block.items.length > BLOCK_LIMITS.maxTabs) {
        throw new Error(`Invalid tabs items at ${path}.items`);
      }
      const items: TabItem[] = block.items.map((item, i) => {
        const ip = `${path}.items[${i}]`;
        if (!isRecord(item)) throw new Error(`Expected object at ${ip}`);
        if (item.count !== undefined && (typeof item.count !== "number" || !Number.isInteger(item.count) || item.count < 0)) {
          throw new Error(`Invalid tab count at ${ip}.count`);
        }
        if (item.active !== undefined && typeof item.active !== "boolean") {
          throw new Error(`Invalid tab active flag at ${ip}.active`);
        }
        const command = assertCommand(item.command, `${ip}.command`, opts);
        if (!command) throw new Error(`Missing tab command at ${ip}.command`);
        return {
          label: assertText(item.label, BLOCK_LIMITS.maxLabel, `${ip}.label`),
          command,
          ...(item.count !== undefined ? { count: item.count } : {}),
          ...(item.active !== undefined ? { active: item.active } : {}),
          ...(item.tone !== undefined ? { tone: assertTone(item.tone, `${ip}.tone`) } : {}),
        };
      });
      return { kind: "tabs", ...(title !== undefined ? { title } : {}), items };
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
