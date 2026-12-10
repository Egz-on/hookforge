import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { RegisterForm } from "./register-form";

const EMAIL = /^Email/;
const PASSWORD = /^Password/;
const WORKSPACE = /^Workspace name/;

function submitButton(): HTMLElement {
  return screen.getByRole("button", { name: "Create workspace" });
}

/** Every id the control points at, joined — proves the wiring as it reads it. */
function describedText(label: RegExp): string {
  const control = screen.getByLabelText(label);
  return (control.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
}

/** The strength hint's live region, found the way a screen reader finds it. */
function strengthRegion(): HTMLElement {
  const ids = (screen.getByLabelText(PASSWORD).getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean);

  for (const id of ids) {
    const region = document.getElementById(id)?.querySelector("[aria-live='polite']");
    if (region instanceof HTMLElement) return region;
  }
  throw new Error("The password field describes no live strength region.");
}

async function fillValid(): Promise<void> {
  await userEvent.type(screen.getByLabelText(EMAIL), "ops@acme.test");
  await userEvent.type(screen.getByLabelText(PASSWORD), "correct horse battery");
  await userEvent.type(screen.getByLabelText(WORKSPACE), "Acme Payments");
}

describe("RegisterForm", () => {
  it("shows the schema's messages on an empty submit and sends nothing", async () => {
    const onSubmit = vi.fn();
    render(<RegisterForm onSubmit={onSubmit} />);

    await userEvent.click(submitButton());

    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(screen.getByText("Use at least 8 characters.")).toBeInTheDocument();
    expect(screen.getByText("Name your workspace.")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("moves focus to the first failing control", async () => {
    render(<RegisterForm onSubmit={vi.fn()} />);

    await userEvent.type(screen.getByLabelText(EMAIL), "ops@acme.test");
    await userEvent.click(submitButton());

    expect(screen.getByLabelText(PASSWORD)).toHaveFocus();
  });

  it("hands the parsed values up when the form validates", async () => {
    const onSubmit = vi.fn();
    render(<RegisterForm onSubmit={onSubmit} />);

    await fillValid();
    await userEvent.click(submitButton());

    expect(onSubmit).toHaveBeenCalledWith({
      email: "ops@acme.test",
      password: "correct horse battery",
      workspaceName: "Acme Payments",
    });
  });

  it("renders server field errors on the fields they name", async () => {
    render(
      <RegisterForm
        onSubmit={vi.fn()}
        fieldErrors={{ email: "That email is already registered." }}
      />,
    );

    await fillValid();
    await userEvent.click(submitButton());

    expect(screen.getByLabelText(EMAIL)).toHaveAttribute("aria-invalid", "true");
    expect(describedText(EMAIL)).toContain("That email is already registered.");
  });

  it("renders a server message on the workspace field under the app's own spelling", async () => {
    // The wire's `workspace_name` never reaches a component: `lib/api/errors.ts`
    // camel-cases every field key it recovers, so the form indexes `fieldErrors`
    // by the same name its Zod schema and its `name` attribute use. The wire
    // spelling is pinned where the conversion happens (`errors.test.ts`) and end
    // to end through the mutation (`use-register.test.tsx`).
    render(
      <RegisterForm onSubmit={vi.fn()} fieldErrors={{ workspaceName: "Name already taken." }} />,
    );

    await fillValid();
    await userEvent.click(submitButton());

    expect(screen.getByLabelText(WORKSPACE)).toHaveAttribute("aria-invalid", "true");
    expect(describedText(WORKSPACE)).toContain("Name already taken.");
  });

  it("renders a form-level failure in the alert banner", () => {
    render(<RegisterForm onSubmit={vi.fn()} errorMessage="Registration is closed." />);

    expect(screen.getByRole("alert")).toHaveTextContent("Registration is closed.");
  });

  it("disables the submit and announces the wait while pending", async () => {
    const onSubmit = vi.fn();
    render(<RegisterForm onSubmit={onSubmit} pending />);

    expect(submitButton()).toBeDisabled();
    expect(submitButton()).toHaveAttribute("aria-busy", "true");

    await userEvent.click(submitButton(), { pointerEventsCheck: 0 });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("describes the password with a live strength hint that exists before it speaks", async () => {
    render(<RegisterForm onSubmit={vi.fn()} />);

    const region = strengthRegion();
    expect(region).toHaveTextContent("At least 8 characters.");

    await userEvent.type(screen.getByLabelText(PASSWORD), "correct-horse-battery-staple-9X");

    // Same node, new content: a region created together with its first message
    // is the one assistive tech misses.
    expect(strengthRegion()).toBe(region);
    expect(region).toHaveTextContent("Password strength: Strong");
  });

  it("never blocks on the strength hint — a weak but legal password still submits", async () => {
    const onSubmit = vi.fn();
    render(<RegisterForm onSubmit={onSubmit} />);

    await userEvent.type(screen.getByLabelText(EMAIL), "ops@acme.test");
    await userEvent.type(screen.getByLabelText(PASSWORD), "password");
    await userEvent.type(screen.getByLabelText(WORKSPACE), "Acme Payments");
    await userEvent.click(submitButton());

    expect(screen.getByLabelText(PASSWORD)).not.toHaveAttribute("aria-invalid");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("says Weak below the contract's minimum, where the field also refuses", async () => {
    render(<RegisterForm onSubmit={vi.fn()} />);

    await userEvent.type(screen.getByLabelText(PASSWORD), "short");
    expect(strengthRegion()).toHaveTextContent("Password strength: Weak");

    await userEvent.click(submitButton());
    expect(screen.getByText("Use at least 8 characters.")).toBeInTheDocument();
  });

  it("wires the controls for autofill", () => {
    render(<RegisterForm onSubmit={vi.fn()} />);

    expect(screen.getByLabelText(EMAIL)).toHaveAttribute("autocomplete", "email");
    expect(screen.getByLabelText(PASSWORD)).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByLabelText(WORKSPACE)).toHaveAttribute("autocomplete", "organization");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <RegisterForm
        onSubmit={vi.fn()}
        errorMessage="Registration is closed."
        fieldErrors={{ workspaceName: "Name already taken." }}
      />,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
