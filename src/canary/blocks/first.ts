import { BLOCK_LIMITS } from "./types.ts";

/** As many items as a block takes, and a title that says when that isn't all of them. One too many would cost the whole pack its page. */
export function firstOf<T>(title: string, items: readonly T[], max: number = BLOCK_LIMITS.maxTableRows): { title: string; items: T[] } {
  return items.length > max ? { title: `${title}, first ${max} of ${items.length}`, items: items.slice(0, max) } : { title, items: [...items] };
}

/** The same for a table's rows. */
export function firstRows<T>(title: string, rows: readonly T[]): { title: string; rows: T[] } {
  const kept = firstOf(title, rows);
  return { title: kept.title, rows: kept.items };
}
