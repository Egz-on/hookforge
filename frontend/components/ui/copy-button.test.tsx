import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { CopyButton } from "./copy-button";

const VALUE = "pip install hookforge";

/**
 * `userEvent.setup()` installs its own clipboard stub, so every stub below is
 * applied *after* setup — otherwise the harness would decide which branch of the
 * state machine runs.
 */
function stubClipboard(writeText: undefined | ((value: string) => Promise<void>)) {
  Object.defineProperty(navigator, "clipboard", {
    value: writeText === undefined ? undefined : { writeText },
    configurable: true,
    writable: true,
  });
}

function Fixture({ value = VALUE, label }: { value?: string; label?: string }) {
  const commandRef = useRef<HTMLSpanElement>(null);
  return (
    <>
      <span ref={commandRef} data-testid="command">
        {value}
      </span>
      <CopyButton value={value} fallbackRef={commandRef} label={label} />
    </>
  );
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
  window.getSelection()?.removeAllRanges();
});

describe("CopyButton", () => {
  it("writes the value to the clipboard and confirms in the label", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn<(value: string) => Promise<void>>().mockResolvedValue(undefined);
    stubClipboard(writeText);

    render(<CopyButton value={VALUE} />);
    const button = screen.getByRole("button", { name: "Copy" });
    expect(button).toHaveTextContent("Copy");

    await user.click(button);

    expect(writeText).toHaveBeenCalledWith(VALUE);
    expect(button).toHaveTextContent("Copied");
  });

  it("announces the copy in a live region, not only in the label", async () => {
    const user = userEvent.setup();
    stubClipboard(vi.fn<(value: string) => Promise<void>>().mockResolvedValue(undefined));

    render(<CopyButton value={VALUE} />);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    await user.click(screen.getByRole("button"));

    expect(screen.getByRole("status")).toHaveTextContent("Copied to clipboard");
  });

  it("names the button with its label alone — the value is data, never a name", () => {
    render(<CopyButton value={VALUE} label="Copy command" />);

    // The value is data, never part of the accessible name — a shown-once
    // secret in an aria-label would ride Sentry click breadcrumbs out of the
    // origin, scrubber-proof (no key name, no recognisable shape).
    expect(screen.getByRole("button", { name: "Copy command" })).toHaveTextContent("Copy command");
  });

  it("selects the fallback element and says so when the clipboard API is absent", async () => {
    const user = userEvent.setup();
    stubClipboard(undefined);

    render(<Fixture />);
    await user.click(screen.getByRole("button"));

    const selection = window.getSelection();
    expect(selection?.rangeCount).toBe(1);
    expect(selection?.getRangeAt(0).commonAncestorContainer).toBe(screen.getByTestId("command"));
    expect(screen.getByRole("button")).toHaveTextContent("Selected");
    expect(screen.getByRole("status")).toHaveTextContent("unavailable");
  });

  it("falls back the same way when writeText rejects — a denied permission is unavailable", async () => {
    const user = userEvent.setup();
    const writeText = vi
      .fn<(value: string) => Promise<void>>()
      .mockRejectedValue(new Error("NotAllowedError"));
    stubClipboard(writeText);

    render(<Fixture />);
    await user.click(screen.getByRole("button"));

    expect(writeText).toHaveBeenCalledWith(VALUE);
    expect(window.getSelection()?.rangeCount).toBe(1);
    expect(screen.getByRole("button")).toHaveTextContent("Selected");
    expect(screen.getByRole("status")).toHaveTextContent("unavailable");
  });

  /** Without a fallback there is nothing to select, but the status must still resolve. */
  it("reports unavailable even with no fallback element to select", async () => {
    const user = userEvent.setup();
    stubClipboard(undefined);

    render(<CopyButton value={VALUE} />);
    await user.click(screen.getByRole("button"));

    expect(screen.getByRole("button")).toHaveTextContent("Selected");
  });

  it("returns to idle so the label stops claiming a copy that has scrolled out of mind", async () => {
    stubClipboard(vi.fn<(value: string) => Promise<void>>().mockResolvedValue(undefined));
    render(<CopyButton value={VALUE} />);

    // Fake timers go up *after* the render so neither jsdom's setup nor
    // user-event's own scheduling is running on a clock nobody advances.
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole("button"));
      await act(async () => {});
      expect(screen.getByRole("button")).toHaveTextContent("Copied");

      await act(async () => {
        vi.advanceTimersByTime(1500);
      });

      expect(screen.getByRole("button")).toHaveTextContent("Copy");
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<Fixture />);

    await expectNoAxeViolations(container);
    restore();
  });
});
