/** One area of a Skribb report: its data, or why Skribb couldn't read it. */
export type Area<T> = { data: T } | { error: string };

/** An area's data, or nothing when it failed, isn't configured (null) or isn't sent yet (undefined). */
export const dataOf = <T>(area: Area<T> | null | undefined): T | undefined =>
  area && "data" in area ? area.data : undefined;
