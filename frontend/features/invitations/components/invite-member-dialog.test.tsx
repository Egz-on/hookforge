import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { InviteMemberDialog } from "./invite-member-dialog";

function renderDialog(overrides: Partial<Parameters<typeof InviteMemberDialog>[0]> = {}) {
  const onOpenChange = vi.fn();
  const onSubmit = vi.fn();
  const onDirty = vi.fn();

  const view = render(
    <InviteMemberDialog
      open
      pending={false}
      onOpenChange={onOpenChange}
      onSubmit={onSubmit}
      onDirty={onDirty}
      {...overrides}
    />,
  );

  return { view, onOpenChange, onSubmit, onDirty };
}

describe("InviteMemberDialog", () => {
  it("renders nothing while closed — a reopened dialog starts with a blank draft", () => {
    renderDialog({ open: false });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("moves focus into the dialog on open — Tab starts inside, not behind it", async () => {
    renderDialog();

    // Radix's focus scope takes the first tabbable, which in this DialogContent
    // is the close button rather than the email field — what matters is that
    // the keyboard user is *inside* the trap, one Tab from the address field.
    await waitFor(() => {
      const dialog = screen.getByRole("dialog");
      expect(dialog.contains(document.activeElement)).toBe(true);
    });
  });

  it("submits the trimmed address and the chosen role", async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderDialog();

    await user.type(screen.getByLabelText(/Email/), "  dana@example.com  ");
    await user.selectOptions(screen.getByLabelText(/Role/), "admin");
    await user.click(screen.getByRole("button", { name: "Send invitation" }));

    expect(onSubmit).toHaveBeenCalledWith({ email: "dana@example.com", role: "admin" });
  });

  it("refuses a bad address inline rather than spending a round-trip", async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderDialog();

    await user.type(screen.getByLabelText(/Email/), "not-an-address");
    await user.click(screen.getByRole("button", { name: "Send invitation" }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText("Enter the email address to invite.")).toBeInTheDocument();
    expect(screen.getByLabelText(/Email/)).toHaveAttribute("aria-invalid", "true");
  });

  it("never offers the owner role — the menu is the guard", () => {
    renderDialog();

    const options = screen.getAllByRole("option").map((option) => option.textContent);
    expect(options).toEqual(["Admin", "Member", "Viewer"]);
  });

  it("shows a server error on its field and clears it through onDirty on the next edit", async () => {
    const user = userEvent.setup();
    const { onDirty } = renderDialog({
      errors: { email: "value is not a valid email address" },
    });

    expect(screen.getByText("value is not a valid email address")).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Email/), "d");

    expect(onDirty).toHaveBeenCalled();
  });

  it("closes through onOpenChange from both Cancel and Escape", async () => {
    const user = userEvent.setup();
    const { onOpenChange } = renderDialog();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);

    onOpenChange.mockClear();
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("locks the form while the send is in flight", () => {
    renderDialog({ pending: true });

    expect(screen.getByLabelText(/Email/)).toBeDisabled();
    expect(screen.getByLabelText(/Role/)).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { view } = renderDialog();

    // The content is portalled out of the render container, so the whole
    // document is the fragment under test.
    await expectNoAxeViolations(view.baseElement);
    restore();
  });
});
