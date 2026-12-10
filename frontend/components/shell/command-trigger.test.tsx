import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { CommandTrigger } from "./command-trigger";

const MAC_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const WINDOWS_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

function stubUserAgent(value: string) {
  Object.defineProperty(navigator, "userAgent", { value, configurable: true });
}

afterEach(() => {
  // `restoreMocks` cannot undo a redefined property. The stub is an own property
  // shadowing jsdom's prototype accessor, so deleting it hands the real one
  // back — otherwise the first test to stub a UA picks the platform for every
  // test after it in the file.
  delete (navigator as { userAgent?: string }).userAgent;
});

describe("CommandTrigger", () => {
  it("opens the palette when pressed", async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(<CommandTrigger onOpen={onOpen} />);

    await user.click(screen.getByRole("button", { name: "Search" }));

    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it.each([
    [MAC_UA, "⌘K", "Meta+K"],
    [WINDOWS_UA, "Ctrl K", "Control+K"],
  ])("resolves the chord for this keyboard after mount", async (userAgent, glyph, aria) => {
    stubUserAgent(userAgent);
    render(<CommandTrigger onOpen={() => {}} />);

    const button = screen.getByRole("button", { name: "Search" });
    await waitFor(() => expect(button).toHaveAttribute("aria-keyshortcuts", aria));
    expect(button).toHaveTextContent(glyph);
  });

  /**
   * The server has no way to know which keyboard is on the other end, so the
   * markup hydration is checked against must not guess. The key cap ships empty
   * and keeps its width, so filling it in costs a repaint and not a reflow.
   */
  it("commits to no chord on the server", () => {
    stubUserAgent(MAC_UA);

    const html = renderToStaticMarkup(<CommandTrigger onOpen={() => {}} />);

    expect(html).toContain("<kbd");
    expect(html).not.toContain("aria-keyshortcuts");
    expect(html).not.toContain("Ctrl");
    expect(html).not.toContain("⌘");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<CommandTrigger onOpen={() => {}} />);

    await expectNoAxeViolations(container);
    restore();
  });
});
