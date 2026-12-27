/**
 * Scaffold a hosted Dovre 2.0 canary Worker folder from `templates/canary-worker` (#698).
 * Never overwrites existing files; installs and deploys nothing.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const TEMPLATE = join(import.meta.dirname, "..", "templates", "canary-worker");
const NAME_RE = /^[a-z][a-z0-9-]{0,40}$/;
const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const REPO_RE = /^[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+$/i;

export type CanaryInstanceOptions = {
  name: string;
  domain?: string;
  repos?: readonly string[];
  owners?: string;
};

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const full = join(dir, f);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

export function canaryInstanceFiles(opts: CanaryInstanceOptions): Record<string, string> {
  if (!NAME_RE.test(opts.name)) {
    throw new Error(`Invalid name "${opts.name}": use lowercase letters, digits, and dashes.`);
  }
  const domain = opts.domain ?? `canary.${opts.name}.example`;
  if (!HOST_RE.test(domain)) {
    throw new Error(`Invalid domain "${domain}": expected a hostname like canary.example.com.`);
  }
  const repos = [...new Set((opts.repos ?? []).map((r) => r.trim().toLowerCase()).filter(Boolean))];
  for (const r of repos) {
    if (!REPO_RE.test(r)) {
      throw new Error(`Invalid repository "${r}": expected owner/repo.`);
    }
  }
  const owners = (opts.owners?.trim() || [...new Set(repos.map((r) => r.split("/")[0]!))].join(","));
  const vars: Record<string, string> = {
    name: opts.name,
    worker: opts.name,
    db: `${opts.name}-db`,
    domain,
    repos: repos.join(","),
    owners,
  };

  const out: Record<string, string> = {};
  for (const file of walk(TEMPLATE)) {
    const rel = relative(TEMPLATE, file).split(sep).join("/").replace(/^gitignore$/, ".gitignore");
    const rendered = readFileSync(file, "utf8").replace(/\{\{(\w+)\}\}/g, (m, k: string) => vars[k] ?? m);
    if (/\{\{\w+\}\}/.test(rendered)) {
      throw new Error(`Unresolved template placeholder in ${rel}`);
    }
    out[rel] = rendered;
  }
  return out;
}

export function writeCanaryInstance(into: string, files: Record<string, string>): string[] {
  const existing = Object.keys(files).filter((p) => existsSync(join(into, p)));
  if (existing.length > 0) {
    throw new Error(`Refusing to overwrite existing files: ${existing.join(", ")}`);
  }
  for (const [rel, body] of Object.entries(files)) {
    const full = join(into, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body, { flag: "wx" });
  }
  return Object.keys(files);
}

function parseArgs(argv: readonly string[]) {
  const dir = argv[0];
  let name = "";
  let domain: string | undefined;
  let repos: string[] | undefined;
  let owners: string | undefined;
  for (let i = 1; i < argv.length; i++) {
    const flag = argv[i];
    const next = argv[i + 1];
    if (flag === "--name" && next) { name = next; i++; }
    else if (flag === "--domain" && next) { domain = next; i++; }
    else if (flag === "--repos" && next) { repos = next.split(","); i++; }
    else if (flag === "--owners" && next) { owners = next; i++; }
  }
  return { dir, name, domain, repos, owners };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.dir || !args.name) {
    console.error("Usage: node scripts/canary-hosted-init.ts <dir> --name <name> [--domain <host>] [--repos owner/a,owner/b] [--owners owner]");
    process.exit(1);
  }
  const files = canaryInstanceFiles({
    name: args.name,
    domain: args.domain,
    repos: args.repos,
    owners: args.owners,
  });
  const written = writeCanaryInstance(resolve(args.dir), files);
  console.log(`Created ${written.length} files in ${resolve(args.dir)}:`);
  for (const f of written) console.log(`  - ${f}`);
  console.log("Next: cd into that folder, run pnpm install, create D1, set Access vars, then run pnpm dev or pnpm deploy.");
}
