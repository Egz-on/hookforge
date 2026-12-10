import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { LinkButton, type LinkButtonProps } from "./link-button";

type LinkButtonVariant = NonNullable<LinkButtonProps["variant"]>;
type LinkButtonSize = NonNullable<LinkButtonProps["size"]>;

const VARIANTS: LinkButtonVariant[] = ["primary", "secondary"];
const SIZES: LinkButtonSize[] = ["sm", "md", "lg"];

const COMBINATIONS = VARIANTS.flatMap((variant) => SIZES.map((size) => [variant, size] as const));

describe("LinkButton", () => {
  /**
   * It looks like a button and it is spelled like one, but navigation must stay
   * navigation: an anchor with an href is what gives it middle-click, "open in
   * new tab", and the link role.
   */
  it.each(COMBINATIONS)(
    "renders the %s/%s combination as an anchor with an href",
    (variant, size) => {
      render(
        <LinkButton href="/quickstart" variant={variant} size={size}>
          Read the quickstart
        </LinkButton>,
      );

      const link = screen.getByRole("link", { name: "Read the quickstart" });
      expect(link.tagName).toBe("A");
      expect(link).toHaveAttribute("href", "/quickstart");
    },
  );

  it("fills a secondary button with the panel surface by default", () => {
    render(
      <LinkButton href="#how" variant="secondary">
        See how it works
      </LinkButton>,
    );

    expect(screen.getByRole("link")).toHaveClass("bg-panel");
  });

  it("drops the panel surface when filled is false", () => {
    render(
      <LinkButton href="#how" variant="secondary" filled={false}>
        See how it works
      </LinkButton>,
    );

    const link = screen.getByRole("link");
    expect(link).not.toHaveClass("bg-panel");
    expect(link).toHaveClass("bg-transparent");
  });

  /** `filled` describes the secondary outline only — the primary carries its own fill. */
  it.each([true, false])("keeps the primary off the panel surface with filled=%s", (filled) => {
    render(
      <LinkButton href="/" filled={filled}>
        Get started
      </LinkButton>,
    );

    const link = screen.getByRole("link");
    expect(link).not.toHaveClass("bg-panel");
    expect(link).toHaveClass("bg-accent");
  });

  it("appends a caller's className instead of replacing the base classes", () => {
    render(
      <LinkButton href="/" className="w-full justify-center">
        Get started
      </LinkButton>,
    );

    const link = screen.getByRole("link");
    expect(link).toHaveClass("w-full", "justify-center");
    expect(link).toHaveClass("inline-flex");
  });

  it("forwards anchor attributes so an external link can opt out of the referrer", () => {
    render(
      <LinkButton href="https://example.com" target="_blank" rel="noreferrer">
        Docs
      </LinkButton>,
    );

    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        {COMBINATIONS.map(([variant, size]) => (
          <LinkButton key={`${variant}-${size}`} href="/" variant={variant} size={size}>
            {`${variant} ${size}`}
          </LinkButton>
        ))}
        <LinkButton href="/" variant="secondary" filled={false}>
          unfilled
        </LinkButton>
      </>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
