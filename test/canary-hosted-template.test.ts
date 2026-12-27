import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { canaryInstanceFiles, writeCanaryInstance } from "../scripts/canary-hosted-init.ts";

function stripJsoncComments(raw: string): string {
  return raw
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n");
}

test("canaryInstanceFiles generates fail-closed hosted canary template with no unresolved placeholders", () => {
  const files = canaryInstanceFiles({
    name: "acme-canary",
    domain: "canary.acme.example",
    repos: ["Acme/Web", "acme/api"],
  });

  const expected = [
    "worker.ts",
    "wrangler.jsonc",
    "package.json",
    "tsconfig.json",
    "wasm.d.ts",
    ".gitignore",
    "README.md",
  ];
  for (const name of expected) {
    assert.ok(name in files, `Missing ${name}`);
    assert.doesNotMatch(files[name]!, /\{\{\w+\}\}/, `Unresolved placeholder in ${name}`);
  }

  assert.match(files["worker.ts"]!, /import wasm from "\.\/resolve\.wasm"/);
  assert.match(files["worker.ts"]!, /from "dovre\/canary\/worker\.ts"/);
  assert.ok((JSON.parse(files["package.json"]!) as { devDependencies: Record<string, string> }).devDependencies["@types/node"]);

  const cfg = JSON.parse(stripJsoncComments(files["wrangler.jsonc"]!)) as {
    name: string;
    workers_dev: boolean;
    preview_urls: boolean;
    compatibility_flags: string[];
    routes: { pattern: string; custom_domain: boolean }[];
    vars: Record<string, string>;
    d1_databases: { binding: string; database_name: string }[];
  };
  assert.equal(cfg.name, "acme-canary");
  assert.equal(cfg.workers_dev, false);
  assert.equal(cfg.preview_urls, false);
  assert.ok(cfg.compatibility_flags.includes("nodejs_compat"));
  assert.equal(cfg.routes[0]!.pattern, "canary.acme.example");
  assert.equal(cfg.vars.CANARY_REPOS, "acme/web,acme/api");
  assert.equal(cfg.vars.REPO_OWNERS, "acme");
  assert.equal(cfg.vars.CF_ACCESS_TEAM, "");
  assert.equal(cfg.vars.CF_ACCESS_AUD, "");
  assert.equal(cfg.d1_databases[0]!.binding, "DB");
  assert.equal(cfg.d1_databases[0]!.database_name, "acme-canary-db");
});

test("canaryInstanceFiles validates inputs and writeCanaryInstance refuses overwrites", () => {
  assert.throws(() => canaryInstanceFiles({ name: "Bad_Name" }), /Invalid name/);
  assert.throws(() => canaryInstanceFiles({ name: "ok", domain: "http://not-a-host" }), /Invalid domain/);
  assert.throws(() => canaryInstanceFiles({ name: "ok", repos: ["badrepo"] }), /Invalid repository/);

  const dir = mkdtempSync(join(tmpdir(), "canary-init-"));
  try {
    const files = canaryInstanceFiles({ name: "demo-canary" });
    const written = writeCanaryInstance(dir, files);
    assert.ok(written.includes("worker.ts"));
    assert.match(readFileSync(join(dir, ".gitignore"), "utf8"), /resolve\.wasm/);
    assert.throws(() => writeCanaryInstance(dir, files), /Refusing to overwrite/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
