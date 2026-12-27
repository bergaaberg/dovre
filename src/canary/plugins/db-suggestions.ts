import type { D1 } from "../../db.ts";
import type { PackAssistResult } from "../pack.ts";
import type { SqlSchemaCatalog } from "./db-engine.ts";

type Key = { id: number; table: string; from: string; to: string | null };
type Relation = { child: string; parent: string; keys: Key[] };
const relations = new WeakMap<SqlSchemaCatalog, Promise<Relation[]>>();
const simple = /^[a-z_]\w*$/i;
const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"';

// Only pay for relationship metadata on the first JOIN of a schema snapshot.
async function loadRelations(db: D1, schema: SqlSchemaCatalog): Promise<Relation[]> {
  const groups = await Promise.all(schema.tables.map(async ({ name, kind }) => {
    if (kind !== "table") return [];
    try {
      const { results } = await db.prepare('PRAGMA foreign_key_list(' + quote(name) + ')').all<Key>();
      const byId = new Map<number, Key[]>();
      for (const key of results) {
        const keys = byId.get(key.id) ?? [];
        keys.push(key);
        byId.set(key.id, keys);
      }
      return Array.from(byId.values(), keys => ({ child: name, parent: keys[0]!.table, keys }));
    } catch {
      // Some D1 bindings restrict individual pragmas. Keep ordinary table completions.
      return [];
    }
  }));
  return groups.flat();
}

type Catalog = SqlSchemaCatalog & { choices?: Map<string, string[]> };

// Restrict this prototype to simple SELECTs. Never interpret a nested scope or
// comment as an alias. Wasm still owns token replacement and literal suppression.
export async function enrichSql(db: D1, schema: Catalog, sql: string, result: PackAssistResult) {
  const before = sql.slice(0, result.replaceStart);
  const join = result.context === "table" && /\bJOIN\s+$/i.test(before);
  const filter = result.context === "column" && before.match(/\b(?:WHERE|AND|OR)\s+(?:(\w+)\.)?(\w+)\s*=\s*$/i);
  if (!join && !filter) return;
  const clean = before.replace(/'(?:[^']|'')*'/g, "?").replace(/\."\w+"/g, ".?");
  if (!/^\s*SELECT\b/i.test(clean) || /--|\/\*|['"`\[;]|\(\s*SELECT\b|\b(?:UNION|EXCEPT|INTERSECT|NATURAL|CROSS)\b/i.test(clean)) return;
  const refs = new Map<string, string>();
  for (const [, table, alias] of clean.matchAll(/\b(?:FROM|JOIN)\s+(\w+)(?:\s+(?:AS\s+)?(?!(?:ON|JOIN|LEFT|RIGHT|INNER|OUTER|FULL|WHERE|GROUP|ORDER|LIMIT)\b)(\w+))?/gi)) {
    const match = schema.tables.find(t => t.name.toLowerCase() === table!.toLowerCase());
    if (match) refs.set((alias || table!).toLowerCase(), match.name);
  }
  if (filter) {
    const table = filter[1] ? refs.get(filter[1].toLowerCase()) : refs.size === 1 ? [...refs.values()][0] : undefined;
    if (!table || result.replaceStart !== result.replaceEnd) return;
    const field = filter[2]!.toLowerCase();
    const choices = schema.choices?.get(table + "." + field) ?? [];
    result.items.unshift(...choices.map(value => ({
      kind: "value", label: value, insert: value, detail: table + "." + field + " · CHECK",
    })));
    return;
  }
  if (!refs.size || !/^\s*;?\s*$/.test(sql.slice(result.replaceEnd))) return;
  if (!relations.has(schema)) relations.set(schema, loadRelations(db, schema));
  const links = await relations.get(schema)!;
  const suggestions = [];
  targets: for (const item of result.items) {
    if (item.kind !== "table" || !simple.test(item.label) || [...refs.values()].includes(item.label)) continue;
    const target = item.label;
    let alias = target[0]!.toLowerCase();
    while (refs.has(alias)) alias += "2";
    for (const [source, table] of refs) {
      for (const { child, parent, keys } of links) {
        if (!((child === table && parent === target) || (parent === table && child === target))) continue;
        if (!keys.every(k => k.to && simple.test(k.to) && simple.test(k.from))) continue;
        const predicate = keys.map(k => {
          const [a, b] = child === target ? [k.from, k.to!] : [k.to!, k.from];
          return alias + "." + quote(a) + " = " + source + "." + quote(b);
        }).join(" AND ");
        suggestions.push({ kind: "join", label: target + " " + alias,
          insert: item.insert + " " + alias + " ON " + predicate, detail: "ON " + predicate });
        if (suggestions.length >= 8) break targets;
      }
    }
  }
  result.items.unshift(...suggestions);
}
