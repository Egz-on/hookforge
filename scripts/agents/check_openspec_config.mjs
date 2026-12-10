#!/usr/bin/env node
// Fails when openspec/config.yaml has a rule that is not a plain string.
//
// OpenSpec 2.0.0 ignores a whole artifact's rules when one item is not a string, and
// `openspec validate` does not report it (only `openspec new change` prints a warning). The usual
// cause is an unquoted ": " inside a rule, which YAML reads as a key/value pair.
//
// Uses the `yaml` package pinned through tools/openspec/package-lock.json (a direct dependency of
// @fission-ai/openspec), so this check parses the file exactly as the CLI does.
// Usage: node scripts/agents/check_openspec_config.mjs   (after `npm ci --prefix tools/openspec`)
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(join(root, "tools", "openspec", "package.json"));
const YAML = require("yaml");

const config = YAML.parse(readFileSync(join(root, "openspec", "config.yaml"), "utf8"));
const problems = [];

for (const [artifact, rules] of Object.entries(config.rules ?? {})) {
  if (!Array.isArray(rules)) {
    problems.push(`rules.${artifact} is not a list`);
    continue;
  }
  rules.forEach((rule, index) => {
    if (typeof rule !== "string") {
      problems.push(`rules.${artifact}[${index}] is not a string (quote it if it contains ": ")`);
    }
  });
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`openspec/config.yaml: ${problem}`);
  process.exit(1);
}
console.log("openspec/config.yaml: all rules are strings");
