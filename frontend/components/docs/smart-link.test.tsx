import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SmartLink } from "./smart-link";

describe("SmartLink", () => {
  it("renders an internal path as a client-side link without a target", () => {
    render(<SmartLink href="/docs/x">Quickstart</SmartLink>);

    const link = screen.getByRole("link", { name: "Quickstart" });
    expect(link).toHaveAttribute("href", "/docs/x");
    expect(link).not.toHaveAttribute("target");
  });

  it("keeps an in-page fragment as a plain anchor without a target", () => {
    render(<SmartLink href="#fragment">Jump</SmartLink>);

    const link = screen.getByRole("link", { name: "Jump" });
    expect(link).toHaveAttribute("href", "#fragment");
    expect(link).not.toHaveAttribute("target");
  });

  it("opens an external URL in a new tab with rel hardening", () => {
    render(<SmartLink href="https://example.com">Example</SmartLink>);

    const link = screen.getByRole("link", { name: "Example" });
    expect(link).toHaveAttribute("href", "https://example.com");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.getAttribute("rel")).toContain("noreferrer");
  });
});
