import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { Tabs, TabsContent, TabsList, TabsTrigger, type TabsVariant } from "./tabs";

const VARIANTS: TabsVariant[] = ["line", "segmented"];

function DeliveryTabs({ variant }: { variant?: TabsVariant }) {
  return (
    <Tabs defaultValue="request" variant={variant}>
      <TabsList aria-label="Delivery detail">
        <TabsTrigger value="request">Request</TabsTrigger>
        <TabsTrigger value="response">Response</TabsTrigger>
        <TabsTrigger value="attempts">Attempts</TabsTrigger>
      </TabsList>
      <TabsContent value="request">POST /hooks/stripe</TabsContent>
      <TabsContent value="response">202 Accepted</TabsContent>
      <TabsContent value="attempts">3 attempts</TabsContent>
    </Tabs>
  );
}

describe("Tabs", () => {
  it.each(VARIANTS)("renders the %s variant with the default tab selected", (variant) => {
    render(<DeliveryTabs variant={variant} />);

    expect(screen.getByRole("tab", { name: "Request" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("POST /hooks/stripe");
  });

  /**
   * This asserts Radix's roving tabindex is actually wired up, not that we
   * implemented it: one Tab reaches the tablist, arrows move within it.
   */
  it("moves selection with the arrow keys and marks the new tab selected", async () => {
    const user = userEvent.setup();
    render(<DeliveryTabs />);

    await user.tab();
    expect(screen.getByRole("tab", { name: "Request" })).toHaveFocus();

    await user.keyboard("{ArrowRight}");

    const response = screen.getByRole("tab", { name: "Response" });
    expect(response).toHaveFocus();
    expect(response).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Request" })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("202 Accepted");
  });

  it("wraps around the end of the tablist", async () => {
    const user = userEvent.setup();
    render(<DeliveryTabs />);

    await user.tab();
    await user.keyboard("{ArrowLeft}");

    expect(screen.getByRole("tab", { name: "Attempts" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("3 attempts");
  });

  it("selects a tab on click", async () => {
    const user = userEvent.setup();
    render(<DeliveryTabs variant="segmented" />);

    await user.click(screen.getByRole("tab", { name: "Attempts" }));

    expect(screen.getByRole("tab", { name: "Attempts" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("3 attempts");
  });

  it("skips a disabled tab during keyboard navigation", async () => {
    const user = userEvent.setup();
    render(
      <Tabs defaultValue="request">
        <TabsList aria-label="Delivery detail">
          <TabsTrigger value="request">Request</TabsTrigger>
          <TabsTrigger value="replay" disabled>
            Replay
          </TabsTrigger>
          <TabsTrigger value="attempts">Attempts</TabsTrigger>
        </TabsList>
        <TabsContent value="request">POST /hooks/stripe</TabsContent>
        <TabsContent value="replay">Replay unavailable</TabsContent>
        <TabsContent value="attempts">3 attempts</TabsContent>
      </Tabs>,
    );

    await user.tab();
    await user.keyboard("{ArrowRight}");

    expect(screen.getByRole("tab", { name: "Attempts" })).toHaveAttribute("aria-selected", "true");
  });

  /**
   * B4. jsdom lays nothing out, so every clip is the same box and the slide
   * itself is verified in a real browser. What is checkable here is the
   * hand-off: once mounted, the line list owns one aria-hidden indicator and
   * flags itself so the per-tab underline (the no-JS state) steps aside.
   */
  it("hands the line underline to one shared, aria-hidden indicator once mounted", () => {
    render(<DeliveryTabs variant="line" />);

    const list = screen.getByRole("tablist");
    expect(list).toHaveAttribute("data-indicator");
    const bars = list.querySelectorAll(':scope > [aria-hidden="true"]');
    expect(bars).toHaveLength(1);
    expect(bars[0]?.getAttribute("style")).toContain("clip-path");
  });

  it("gives the segmented variant no indicator", () => {
    render(<DeliveryTabs variant="segmented" />);

    const list = screen.getByRole("tablist");
    expect(list).not.toHaveAttribute("data-indicator");
    expect(list.querySelector('[aria-hidden="true"]')).toBeNull();
  });

  it("still reports changes to a controlled caller", async () => {
    const user = userEvent.setup();
    const changes: string[] = [];
    render(
      <Tabs value="request" onValueChange={(next) => changes.push(next)}>
        <TabsList aria-label="Delivery detail">
          <TabsTrigger value="request">Request</TabsTrigger>
          <TabsTrigger value="response">Response</TabsTrigger>
        </TabsList>
      </Tabs>,
    );

    await user.click(screen.getByRole("tab", { name: "Response" }));

    // Radix reports on mousedown and again on focus (automatic activation),
    // so a caller that never updates hears it twice. Forwarded as is.
    expect(new Set(changes)).toEqual(new Set(["response"]));
    // Controlled: nothing moves until the caller says so.
    expect(screen.getByRole("tab", { name: "Request" })).toHaveAttribute("aria-selected", "true");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        {VARIANTS.map((variant) => (
          <DeliveryTabs key={variant} variant={variant} />
        ))}
      </>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
