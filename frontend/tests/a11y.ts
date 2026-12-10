import axe, { type AxeResults, type RunOptions } from "axe-core";
import { expect } from "vitest";

/**
 * Runs axe over a rendered fragment and fails with the rule ids and the offending
 * markup rather than a bare boolean — a violation should be actionable from the
 * test output alone.
 *
 * We drive `axe-core` directly instead of pulling in a matcher library: the
 * published Vitest adapters lag the Vitest majors, and this is twelve lines.
 */
export async function expectNoAxeViolations(
  container: Element = document.body,
  options: RunOptions = {},
): Promise<void> {
  const results: AxeResults = await axe.run(container, {
    // Colour contrast needs real layout and paint; jsdom has neither, so it is
    // asserted in the Playwright sweep (both themes) instead of here.
    rules: { "color-contrast": { enabled: false } },
    ...options,
  });

  const summary = results.violations
    .map(
      (violation) =>
        `${violation.id} (${violation.impact}): ${violation.help}\n  ${violation.nodes
          .map((node) => node.html)
          .join("\n  ")}`,
    )
    .join("\n\n");

  expect(summary, summary).toBe("");
}

/**
 * Mounts the assertion under an explicit theme. Both token sets must be
 * semantically identical — only the values change — so every primitive is
 * checked in both rather than in whichever one happens to be default.
 */
export function withTheme(theme: "dark" | "light"): () => void {
  const previous = document.documentElement.dataset.theme;
  document.documentElement.dataset.theme = theme;
  return () => {
    if (previous === undefined) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = previous;
  };
}
