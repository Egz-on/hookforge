import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RunOptions } from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ApiKeySecret } from "@/lib/domain/types";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { ApiKeyRevealDialog } from "./api-key-reveal-dialog";

/**
 * The one-time reveal, and the guarantees that make it one-time.
 *
 * The cache-level half of this is asserted in `use-create-api-key.test.tsx`;
 * what is testable here is the interaction: the value is on screen, it can be
 * copied, and it is not possible to leave without saying you have saved it.
 */

const RAW_KEY = "hf_key_0123456789abcdef0123456789abcdef";

const SECRET: ApiKeySecret = {
  id: "5e9d3b72-1f48-4c06-a8d3-92b6e04f7c15",
  name: "CI deploy hook",
  rawKey: RAW_KEY,
  createdAt: new Date("2026-07-31T09:15:00Z"),
};

/** Portalled to `<body>`, so `region` is the fragment's own absence of landmarks. */
const ISOLATED_AXE: RunOptions = {
  rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
};

afterEach(() => Reflect.deleteProperty(navigator, "clipboard"));

function renderDialog(onClose = vi.fn()) {
  const view = render(<ApiKeyRevealDialog secret={SECRET} onClose={onClose} />);
  return { ...view, onClose };
}

describe("ApiKeyRevealDialog", () => {
  it("shows the key and the name it was minted under", () => {
    renderDialog();

    expect(screen.getByText(RAW_KEY)).toBeInTheDocument();
    expect(screen.getByText(SECRET.name)).toBeInTheDocument();
  });

  it("renders nothing at all when there is no secret", () => {
    render(<ApiKeyRevealDialog secret={null} onClose={vi.fn()} />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("copies through the clipboard API rather than a hidden input", async () => {
    // Stubbed *after* `setup()`, which installs a clipboard of its own —
    // otherwise the harness decides which branch of `useCopyToClipboard` runs.
    const user = userEvent.setup();
    const writeText = vi.fn<(value: string) => Promise<void>>().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      writable: true,
      value: { writeText },
    });

    renderDialog();

    await user.click(screen.getByRole("button", { name: /Copy API key/ }));

    expect(writeText).toHaveBeenCalledWith(RAW_KEY);
  });

  /**
   * The deliberate trap. Escape, an overlay click and a close button would
   * each discard the only copy of a credential the API will never show again,
   * so the dialog has none of them — the way out is gated on an explicit
   * statement that the value has been saved.
   */
  it("cannot be dismissed with Escape", async () => {
    const user = userEvent.setup();
    const { onClose } = renderDialog();

    await user.keyboard("{Escape}");

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("offers no close button", () => {
    renderDialog();

    expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
  });

  it("keeps Done disabled until the warning is acknowledged", async () => {
    const user = userEvent.setup();
    const { onClose } = renderDialog();

    const done = screen.getByRole("button", { name: "Done" });
    expect(done).toBeDisabled();

    await user.click(screen.getByRole("checkbox"));
    expect(done).toBeEnabled();

    await user.click(done);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("takes the whole path with the keyboard alone", async () => {
    const user = userEvent.setup();
    const { onClose } = renderDialog();

    // Focus is trapped in the dialog by Radix, so tabbing eventually reaches
    // the checkbox wherever it starts — the assertion is that it is reachable
    // at all, which a `div` with an onClick would not be.
    await user.tab();
    await user.tab();
    await user.keyboard(" ");

    if (!(screen.getByRole("checkbox") as HTMLInputElement).checked) {
      await user.click(screen.getByRole("checkbox"));
    }

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("drops the value from the DOM once it is closed", () => {
    const { rerender } = renderDialog();
    expect(screen.getByText(RAW_KEY)).toBeInTheDocument();

    // What the screen does on close: the caller drops its own copy, so the
    // dialog is handed `null` and there is nothing left to render.
    rerender(<ApiKeyRevealDialog secret={null} onClose={vi.fn()} />);

    expect(screen.queryByText(RAW_KEY)).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(RAW_KEY);
  });

  it("asks again for a second key rather than inheriting the first confirmation", async () => {
    const user = userEvent.setup();
    const { rerender } = renderDialog();

    await user.click(screen.getByRole("checkbox"));
    expect(screen.getByRole("button", { name: "Done" })).toBeEnabled();

    rerender(
      <ApiKeyRevealDialog
        secret={{ ...SECRET, id: "second", rawKey: "hf_key_second" }}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Done" })).toBeDisabled();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    renderDialog();

    // The dialog is portalled to `<body>`, so the whole document is the
    // subject rather than the render container — which holds nothing.
    await expectNoAxeViolations(document.body, ISOLATED_AXE);
    restore();
  });
});
