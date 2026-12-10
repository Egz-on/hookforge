import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { AuthCard, AuthFormBanner } from "./auth-card";

describe("AuthCard", () => {
  it("renders the title as the screen's only h1", () => {
    render(
      <AuthCard title="Sign in">
        <p>form</p>
      </AuthCard>,
    );

    expect(screen.getAllByRole("heading")).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Sign in");
  });

  it("renders the subtitle, the children and the alt-action footer", () => {
    render(
      <AuthCard
        title="Sign in"
        subtitle="Pick the console back up."
        footer={<a href="/register">Create a workspace</a>}
      >
        <button type="submit">Sign in</button>
      </AuthCard>,
    );

    expect(screen.getByText("Pick the console back up.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create a workspace" })).toHaveAttribute(
      "href",
      "/register",
    );
  });

  it("claims no landmark of its own — the route's <main> is the page's one region", () => {
    const { container } = render(
      <AuthCard title="Sign in">
        <p>form</p>
      </AuthCard>,
    );

    expect(container.querySelector("main, section, header, nav")).toBeNull();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <AuthCard
        title="Create a workspace"
        subtitle="One workspace holds your endpoints."
        footer={<a href="/login">Sign in</a>}
      >
        <AuthFormBanner message="That email is already registered." />
      </AuthCard>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});

describe("AuthFormBanner", () => {
  it("keeps the alert region mounted before it has anything to say", () => {
    const { rerender } = render(<AuthFormBanner message={null} />);

    const region = screen.getByRole("alert");
    expect(region).toBeEmptyDOMElement();

    rerender(<AuthFormBanner message="Invalid email or password." />);

    // Same node, new content — assistive tech watching it announces the change,
    // which is exactly what a region created *with* its first message misses.
    expect(screen.getByRole("alert")).toBe(region);
    expect(region).toHaveTextContent("Invalid email or password.");
  });
});
