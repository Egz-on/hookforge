import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { RegisterScreen } from "./register-screen";

/** Stubbed for the same reason as on the login screen — see `login-screen.test`. */
const useRegister = vi.hoisted(() => vi.fn());
vi.mock("../hooks/use-register", () => ({ useRegister }));

const submit = vi.fn();

beforeEach(() => {
  useRegister.mockReturnValue({
    submit,
    isPending: false,
    errorMessage: null,
    fieldErrors: {},
    reset: vi.fn(),
  });
});

describe("RegisterScreen", () => {
  it("renders the card, the form and the alt action", () => {
    render(<RegisterScreen />);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Create a workspace");
    expect(screen.getByRole("button", { name: "Create workspace" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  });

  it("carries ?next through to the login screen and into the mutation", () => {
    render(<RegisterScreen next="/dashboard/endpoints" />);

    expect(useRegister).toHaveBeenCalledWith({ next: "/dashboard/endpoints" });
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login?next=%2Fdashboard%2Fendpoints",
    );
  });

  it("submits the form through the mutation", async () => {
    render(<RegisterScreen />);

    await userEvent.type(screen.getByLabelText(/^Email/), "ops@acme.test");
    await userEvent.type(screen.getByLabelText(/^Password/), "correct horse battery");
    await userEvent.type(screen.getByLabelText(/^Workspace name/), "Acme Payments");
    await userEvent.click(screen.getByRole("button", { name: "Create workspace" }));

    expect(submit).toHaveBeenCalledWith({
      email: "ops@acme.test",
      password: "correct horse battery",
      workspaceName: "Acme Payments",
    });
  });

  it("surfaces the mutation's failure in the banner and its pending state on the button", () => {
    useRegister.mockReturnValue({
      submit,
      isPending: true,
      errorMessage: "That email is already registered.",
      fieldErrors: {},
      reset: vi.fn(),
    });
    render(<RegisterScreen />);

    expect(screen.getByRole("alert")).toHaveTextContent("That email is already registered.");
    expect(screen.getByRole("button", { name: "Create workspace" })).toBeDisabled();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<RegisterScreen next="/dashboard" />);

    await expectNoAxeViolations(container);
    restore();
  });
});
