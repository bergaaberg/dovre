/**
 * Start an app that Dovre's Launchpad can show, or prepare one that's already there (dovre#599).
 * Writes files into the app's folder, never over one that exists. Commits, installs and deploys nothing.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { stringify } from "yaml";

const TEMPLATES = join(import.meta.dirname, "..", "templates", "launchpad");
const ID_RE = /^[a-z](?:-?[a-z0-9]){0,31}$/;
const USAGE = `Usage:
  pnpm launchpad new <dir>      a new Cloudflare Worker app
  pnpm launchpad adopt <dir>    an app you already have
Options: [--id my-app] [--name "My app"] [--about "One line"] [--owner @you] [--dry-run]`;

export type LaunchOptions = { mode: "new" | "adopt"; dir: string; id?: string; name?: string; about?: string; owner?: string };
export type LaunchPlan = {
  id: string;
  name: string;
  /** What to write, by path in the app's folder. */
  files: Record<string, string>;
  /** Already there, so left as they are. */
  kept: string[];
  next: string[];
};

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const full = join(dir, f);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

function template(set: string, vars: Record<string, string>): Record<string, string> {
  const root = join(TEMPLATES, set);
  return Object.fromEntries(walk(root).map((file) => {
    const rel = relative(root, file).split(sep).join("/").replace(/^gitignore$/, ".gitignore");
    return [rel, readFileSync(file, "utf8").replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
      if (!Object.hasOwn(vars, key)) throw new Error(`Unknown placeholder ${key} in ${rel}`);
      return vars[key]!;
    })];
  }));
}

/** JSON with comments and trailing commas, as wrangler.jsonc is written. */
function parseJsonc(raw: string): unknown {
  const plain = raw.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === '"' ? m : " "));
  return JSON.parse(plain.replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g, (m) => (m === "," ? "" : m)));
}

/** The Worker a folder holds, or undefined when it holds none. */
export function workerIn(dir: string): { name?: string; main?: string } | undefined {
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  for (const file of ["wrangler.jsonc", "wrangler.json"]) {
    if (!existsSync(join(dir, file))) continue;
    try {
      const cfg = parseJsonc(readFileSync(join(dir, file), "utf8")) as Record<string, unknown>;
      return { name: str(cfg.name), main: str(cfg.main) };
    } catch {
      throw new Error(`Couldn't read ${file}.`);
    }
  }
  if (!existsSync(join(dir, "wrangler.toml"))) return undefined;
  // Only the lines above the first table are the Worker's own.
  const top = readFileSync(join(dir, "wrangler.toml"), "utf8").split(/^\s*\[/m)[0]!;
  const read = (key: string) => new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']+)["']`, "m").exec(top)?.[1];
  return { name: read("name"), main: read("main") };
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

export function planLaunch(opts: LaunchOptions): LaunchPlan {
  const { mode, dir } = opts;
  const there = existsSync(dir) ? readdirSync(dir).filter((f) => f !== ".git" && f !== ".DS_Store") : undefined;
  if (mode === "new" && there?.length) throw new Error(`${dir} isn't empty. Use adopt for an app that's already there.`);
  if (mode === "adopt" && !there) throw new Error(`${dir} doesn't exist. Use new to start an app.`);

  const id = opts.id ?? basename(dir).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!ID_RE.test(id)) throw new Error(`"${id}" can't be an app's id. Pass --id with lowercase letters, digits and dashes.`);
  const spaced = id.replaceAll("-", " ");
  const name = oneLine(opts.name ?? "") || spaced[0]!.toUpperCase() + spaced.slice(1);
  const about = oneLine(opts.about ?? "") || `${name}, one of the apps on Dovre's Launchpad.`;
  const vars = { id, name, about, nameJson: JSON.stringify(name) };

  const worker = mode === "new" ? { name: id, main: "src/index.ts" } : workerIn(dir);
  const typed = mode === "new" || existsSync(join(dir, "tsconfig.json"));
  const way = typed && worker ? "rpc" : typed ? "http" : undefined;
  const has = (rel: string) => existsSync(join(dir, rel));

  const wanted: Record<string, string> = {
    ...(mode === "new" ? template("worker", vars) : {}),
    ...template("docs", vars),
    "peak.yaml": stringify({
      name,
      description: about,
      tier: "active",
      ...(opts.owner ? { owner: opts.owner } : {}),
      ...(worker?.name ? { provider: "cloudflare", runs: { workers: [worker.name] } } : {}),
      docs: { architecture: "docs/ARCHITECTURE.md", rules: "AGENTS.md" },
    }),
  };
  // Both or neither: half of them would import an ops.ts that says something else.
  const ops = way ? { ...template("ops", vars), ...template(way, vars) } : {};
  const taken = Object.keys(ops).filter(has);
  if (taken.length === 0) Object.assign(wanted, ops);

  const kept = [...Object.keys(wanted).filter(has), ...taken];
  const files = Object.fromEntries(Object.entries(wanted).filter(([rel]) => !kept.includes(rel)));

  const key = `APP_${id.toUpperCase().replaceAll("-", "_")}`;
  const binding = `{ "binding": "${key}", "service": "${worker?.name ?? id}", "entrypoint": "Ops" }`;
  const next: string[] = [];
  if (mode === "new") next.push("Install, try and deploy it:\n  pnpm install && pnpm dev\n  pnpm deploy:worker");
  if (mode === "adopt" && taken.length > 0) {
    next.push(`${taken.join(" and ")} ${taken.length > 1 ? "are" : "is"} already there, so nothing was added for Dovre to call. It needs health() and ops(), as in dovre/docs/LAUNCHPAD.md.`);
  } else if (mode === "adopt" && way === "rpc") {
    next.push(`Add this line to ${worker?.main ?? "the Worker's main file"} with the right path to src/dovre.ts, then deploy the app:\n  export { Ops } from "./dovre.ts";`);
  } else if (mode === "adopt" && way === "http") {
    next.push("Call dovre() from src/dovre.ts first in your request handler, give the app a long random DOVRE_TOKEN, and deploy it.");
  } else if (!way) {
    next.push("This folder has no tsconfig.json, so no code was added. The app needs to answer health() and ops(), as in dovre/docs/LAUNCHPAD.md.");
  }
  next.push("Say how it's doing in src/ops.ts.");
  next.push(
    worker
      ? `Once the app is deployed, connect it: add this to "services" in your Dovre's wrangler.jsonc, then deploy Dovre:\n  ${binding}`
      : `Once the app is deployed, connect it: give your Dovre ${key}_URL (such as https://${id}.example.com/_dovre) and the secret ${key}_TOKEN.`,
  );
  return { id, name, files, kept, next: way && taken.length === 0 ? next : next.filter((n) => !n.startsWith("Say how")) };
}

export function writeLaunch(dir: string, files: Record<string, string>): void {
  for (const [rel, body] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body, { flag: "wx" });
  }
}

function main(argv: string[]): void {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      id: { type: "string" },
      name: { type: "string" },
      about: { type: "string" },
      owner: { type: "string" },
      "dry-run": { type: "boolean" },
    },
  });
  const [mode, to] = positionals;
  if ((mode !== "new" && mode !== "adopt") || !to || positionals.length > 2) throw new Error(USAGE);
  const dir = resolve(to);
  const plan = planLaunch({ mode, dir, id: values.id, name: values.name, about: values.about, owner: values.owner });
  const names = Object.keys(plan.files).sort();
  if (!values["dry-run"]) writeLaunch(dir, plan.files);
  console.log(`${values["dry-run"] ? "Would write" : "Wrote"} ${names.length} files in ${dir}${names.length ? ":" : "."}`);
  for (const f of names) console.log(`  ${f}`);
  if (plan.kept.length > 0) console.log(`Already there, left alone: ${plan.kept.join(", ")}`);
  console.log("\nNext:");
  plan.next.forEach((step, i) => console.log(`${i + 1}. ${step}`));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
