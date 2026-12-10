import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { LoginScreen } from "./login-screen";

/**
 * The hook is stubbed rather than provided: `useLogin` reaches through TanStack
 * Query, the session provider and the router, and standing all three up would
 * make this a test of the provider tree instead of the screen. The redirect and
 * the real mutation belong to the e2e suite; what is worth asserting here is
 * that the screen hands the hook's values to the form and nothing else.
 */
const useLogin = vi.hoisted(() => vi.fn());
vi.mock("../hooks/use-login", () => ({ useLogin }));

const submit = vi.fn();

beforeEach(() => {
  useLogin.mockReturnValue({
    submit,
    isPending: false,
    errorMessage: null,
    fieldErrors: {},
    reset: vi.fn(),
  });
});

describe("LoginScreen", () => {
  it("renders the card, the form and the alt action", () => {
    render(<LoginScreen />);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Sign in");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create a workspace" })).toHaveAttribute(
      "href",
      "/register",
    );
  });

  it("carries ?next through to the register screen and into the mutation", () => {
    render(<LoginScreen next="/dashboard/endpoints" />);

    expect(useLogin).toHaveBeenCalledWith({ next: "/dashboard/endpoints" });
    expect(screen.getByRole("link", { name: "Create a workspace" })).toHaveAttribute(
      "href",
      "/register?next=%2Fdashboard%2Fendpoints",
    );
  });

  it("submits the form through the mutation", async () => {
    render(<LoginScreen />);

    await userEvent.type(screen.getByLabelText(/^Email/), "ops@acme.test");
    await userEvent.type(screen.getByLabelText(/^Password/), "correct horse");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(submit).toHaveBeenCalledWith({ email: "ops@acme.test", password: "correct horse" });
  });

  it("surfaces the mutation's failure in the banner and its pending state on the button", () => {
    useLogin.mockReturnValue({
      submit,
      isPending: true,
      errorMessage: "Invalid email or password.",
      fieldErrors: {},
      reset: vi.fn(),
    });
    render(<LoginScreen />);

    expect(screen.getByRole("alert")).toHaveTextContent("Invalid email or password.");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<LoginScreen next="/dashboard" />);

    await expectNoAxeViolations(container);
    restore();
  });
});
