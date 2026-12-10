import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * The guard on the guard.
 *
 * `eslint.config.mjs` is the only thing keeping the dependency rule from being a
 * diagram nobody enforces — and a lint rule can be disabled, renamed or quietly
 * dropped by a config refactor without a single test going red. So this spawns a
 * real ESLint over a file that is *known* to break the rule, and fails if it
 * passes. If the boundaries plugin ever stops being wired up, this is what says so.
 *
 * The fixture is a miniature of the source tree (`components/ui/…` importing
 * `@/lib/api/…`) with its own config that re-exports the real one, and ESLint is
 * run from inside it: the plugin types both the file and its dependency by their
 * path relative to the working directory, so the layout has to be reproduced for
 * the real policy table to apply.
 */

const FIXTURE_DIR = resolve(process.cwd(), "tests/fixtures/boundary-violation");
const OFFENDING_FILE = "components/ui/rogue-panel.tsx";

/** A cold ESLint spawn parses the flat config and the TypeScript resolver. */
const LINT_TIMEOUT_MS = 60_000;

interface EslintMessage {
  ruleId: string | null;
  message: string;
}

interface EslintResult {
  filePath: string;
  messages: EslintMessage[];
}

function lintFixture() {
  const result = spawnSync("npx", ["eslint", "--format", "json", OFFENDING_FILE], {
    cwd: FIXTURE_DIR,
    encoding: "utf8",
  });

  // Failing to launch, or dying on a config error, both leave stdout empty or
  // absent. Parsing it first would replace the diagnostic collected here with a
  // TypeError or a JSON syntax error — the one thing this test must not do is
  // hide why ESLint could not answer.
  if (result.error) {
    throw new Error(`eslint failed to launch: ${result.error.message}`);
  }

  // Plugins may print notices above the report, so the JSON is taken from the
  // last line rather than from the whole stream.
  const json = (result.stdout ?? "").trim().split("\n").at(-1) ?? "";
  if (!json.startsWith("[")) {
    throw new Error(
      `eslint produced no JSON report (exit ${result.status})\n${result.stderr ?? ""}`,
    );
  }

  return {
    status: result.status,
    stderr: result.stderr,
    results: JSON.parse(json) as EslintResult[],
  };
}

describe("the dependency rule", () => {
  it(
    "fails lint when a ui component imports the api layer",
    () => {
      const { status, stderr, results } = lintFixture();

      expect(status, `eslint exited ${status}\n${stderr}`).not.toBe(0);

      const ruleIds = results.flatMap((result) =>
        result.messages.map((message) => message.ruleId ?? ""),
      );

      expect(
        ruleIds.some((ruleId) => ruleId.startsWith("boundaries/")),
        ruleIds.join(", "),
      ).toBe(true);
    },
    LINT_TIMEOUT_MS,
  );
});
