import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import AppLoading from "./loading";

describe("app/(app)/loading", () => {
  /**
   * `Skeleton` is hidden from assistive technology by design — it is a shape,
   * not information — so the wait has to be announced by the region that owns
   * it, and politely: nothing has gone wrong, and interrupting whatever is being
   * read out to say "loading" is never worth it.
   */
  it("announces the wait the skeletons cannot", () => {
    render(<AppLoading />);

    const region = screen.getByRole("status");
    expect(region).toHaveAttribute("aria-busy", "true");
    expect(region).toHaveTextContent("Loading");
  });

  /** It renders inside `AppShell`'s `<main>`; a second landmark would nest one. */
  it("adds no landmark of its own", () => {
    const { container } = render(<AppLoading />);

    expect(container.querySelector("main")).toBeNull();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<AppLoading />);

    await expectNoAxeViolations(container);
    restore();
  });
});
