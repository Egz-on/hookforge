import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RunOptions } from "axe-core";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { CreateApiKeyDialog } from "./create-api-key-dialog";

/**
 * The dialog is checked in isolation and it portals to `<body>`, so axe's
 * `region` rule — "all page content should be contained by landmarks" —
 * reports the fragment itself. Page structure is asserted where it is decided.
 * `color-contrast` is repeated because the helper's `rules` default is
 * replaced wholesale, not merged into.
 */
const ISOLATED_AXE: RunOptions = {
  rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
};

function renderDialog(overrides: Partial<Parameters<typeof CreateApiKeyDialog>[0]> = {}) {
  const onSubmit = vi.fn();
  const onOpenChange = vi.fn();
  const onDirty = vi.fn();

  const view = render(
    <CreateApiKeyDialog
      open
      onOpenChange={onOpenChange}
      onSubmit={onSubmit}
      onDirty={onDirty}
      {...overrides}
    />,
  );

  return { ...view, onSubmit, onOpenChange, onDirty };
}

describe("CreateApiKeyDialog", () => {
  it("renders nothing at all while closed", () => {
    renderDialog({ open: false });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("submits a name with no expiry as never-expires", async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderDialog();

    await user.type(screen.getByLabelText(/Name/), "CI deploy hook");
    await user.click(screen.getByRole("button", { name: "Create key" }));

    expect(onSubmit).toHaveBeenCalledWith({ name: "CI deploy hook", expiresAt: null });
  });

  /**
   * The date leaves the dialog pinned to *local* midnight — computed here with
   * the same expression the schema helper uses, so the assertion is about the
   * local-not-UTC choice and passes in every timezone.
   */
  it("pins a chosen expiry to local midnight as an ISO instant", async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderDialog();

    await user.type(screen.getByLabelText(/Name/), "Nightly sync");
    // Keystroke simulation does not work on `type="date"` inputs — see
    // time-range-picker.test.tsx for the same workaround.
    fireEvent.change(screen.getByLabelText(/Expires/), { target: { value: "2026-09-01" } });
    await user.click(screen.getByRole("button", { name: "Create key" }));

    expect(onSubmit).toHaveBeenCalledWith({
      name: "Nightly sync",
      expiresAt: new Date("2026-09-01T00:00:00").toISOString(),
    });
  });

  it("refuses an empty name locally rather than spending a round-trip", async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderDialog();

    await user.click(screen.getByRole("button", { name: "Create key" }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/Name the key/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Name/)).toHaveAttribute("aria-invalid", "true");
  });

  it("shows a server field error and clears it on the next edit", async () => {
    const user = userEvent.setup();
    const { onDirty, rerender, onOpenChange, onSubmit } = renderDialog({
      errors: { name: "String should have at most 255 characters" },
    });

    expect(screen.getByText(/at most 255 characters/)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Name/), "a");
    expect(onDirty).toHaveBeenCalled();

    // The caller clears its error state through onDirty; once it re-renders
    // with none, the message is gone.
    rerender(
      <CreateApiKeyDialog
        open
        onOpenChange={onOpenChange}
        onSubmit={onSubmit}
        onDirty={onDirty}
        errors={{}}
      />,
    );
    expect(screen.queryByText(/at most 255 characters/)).not.toBeInTheDocument();
  });

  it("cancels through the caller — the dialog owns no open state of its own", async () => {
    const user = userEvent.setup();
    const { onOpenChange, onSubmit } = renderDialog();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSubmit).not.toHaveBeenCalled();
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
