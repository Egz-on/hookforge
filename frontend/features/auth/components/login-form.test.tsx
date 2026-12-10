import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { LoginForm } from "./login-form";

const EMAIL = /^Email/;
const PASSWORD = /^Password/;

function submitButton(): HTMLElement {
  return screen.getByRole("button", { name: "Sign in" });
}

async function fillValid(): Promise<void> {
  await userEvent.type(screen.getByLabelText(EMAIL), "ops@acme.test");
  await userEvent.type(screen.getByLabelText(PASSWORD), "correct horse");
}

describe("LoginForm", () => {
  it("shows the schema's messages on an empty submit and sends nothing", async () => {
    const onSubmit = vi.fn();
    render(<LoginForm onSubmit={onSubmit} />);

    await userEvent.click(submitButton());

    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(screen.getByText("Enter your password.")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("marks the failing controls invalid and moves focus to the first of them", async () => {
    render(<LoginForm onSubmit={vi.fn()} />);

    await userEvent.click(submitButton());

    expect(screen.getByLabelText(EMAIL)).toHaveAttribute("aria-invalid", "true");
    // Without this the keyboard user presses submit and nothing appears to
    // happen — the messages render below the fold of their attention.
    expect(screen.getByLabelText(EMAIL)).toHaveFocus();
  });

  it("hands the parsed values up when the form validates", async () => {
    const onSubmit = vi.fn();
    render(<LoginForm onSubmit={onSubmit} />);

    await fillValid();
    await userEvent.click(submitButton());

    expect(onSubmit).toHaveBeenCalledWith({ email: "ops@acme.test", password: "correct horse" });
  });

  it("clears a field's message once that field is corrected, and only then", async () => {
    render(<LoginForm onSubmit={vi.fn()} />);
    await userEvent.click(submitButton());

    await userEvent.type(screen.getByLabelText(EMAIL), "ops@");
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(EMAIL), "acme.test");
    expect(screen.queryByText("Enter a valid email address.")).not.toBeInTheDocument();
    // The untouched field keeps its message — re-validating everything on every
    // keystroke would scold the user about a field they have not reached.
    expect(screen.getByText("Enter your password.")).toBeInTheDocument();
  });

  it("renders a server field error on the field it names", async () => {
    render(<LoginForm onSubmit={vi.fn()} fieldErrors={{ email: "No such account." }} />);

    await fillValid();
    await userEvent.click(submitButton());

    const email = screen.getByLabelText(EMAIL);
    expect(email).toHaveAttribute("aria-invalid", "true");
    const describedBy = (email.getAttribute("aria-describedby") ?? "").split(" ");
    expect(describedBy.map((id) => document.getElementById(id)?.textContent).join(" ")).toContain(
      "No such account.",
    );
  });

  it("drops a server field error as soon as that field is edited", async () => {
    render(<LoginForm onSubmit={vi.fn()} fieldErrors={{ email: "No such account." }} />);

    await fillValid();
    await userEvent.click(submitButton());
    expect(screen.getByText("No such account.")).toBeInTheDocument();

    // The message described a value that no longer exists; leaving it up reads
    // as the correction having been rejected before it was ever sent.
    await userEvent.type(screen.getByLabelText(EMAIL), "x");
    expect(screen.queryByText("No such account.")).not.toBeInTheDocument();
  });

  it("renders a form-level failure in the alert banner", () => {
    render(<LoginForm onSubmit={vi.fn()} errorMessage="Invalid email or password." />);

    expect(screen.getByRole("alert")).toHaveTextContent("Invalid email or password.");
    // A credential failure names no field: marking one would tell the user which
    // half was wrong, which is exactly what the backend refuses to disclose.
    expect(screen.getByLabelText(EMAIL)).not.toHaveAttribute("aria-invalid");
  });

  it("disables the submit and announces the wait while pending", async () => {
    const onSubmit = vi.fn();
    render(<LoginForm onSubmit={onSubmit} pending />);

    expect(submitButton()).toBeDisabled();
    expect(submitButton()).toHaveAttribute("aria-busy", "true");

    await userEvent.click(submitButton(), { pointerEventsCheck: 0 });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("wires the controls for autofill and for the right on-screen keyboard", () => {
    render(<LoginForm onSubmit={vi.fn()} />);

    expect(screen.getByLabelText(EMAIL)).toHaveAttribute("autocomplete", "email");
    expect(screen.getByLabelText(EMAIL)).toHaveAttribute("type", "email");
    expect(screen.getByLabelText(PASSWORD)).toHaveAttribute("autocomplete", "current-password");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <LoginForm
        onSubmit={vi.fn()}
        errorMessage="Invalid email or password."
        fieldErrors={{ email: "No such account." }}
      />,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
