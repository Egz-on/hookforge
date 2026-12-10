import type { RunOptions } from "axe-core";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./dropdown-menu";

/**
 * An open menu is portalled to `<body>`, so axe's `region` rule — "all page
 * content should be contained by landmarks" — reports the popper wrapper for
 * every overlay checked in isolation. Page structure is asserted where it is
 * actually decided, in the shell and route tests that own the landmarks.
 *
 * `color-contrast` is repeated because the helper's `rules` default is replaced
 * wholesale by anything passed here, not merged into.
 */
const OVERLAY_AXE: RunOptions = {
  rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
};

function Example({
  onReplay = () => {},
  onDelete = () => {},
  onSelectEndpoint = () => {},
}: {
  onReplay?: () => void;
  onDelete?: () => void;
  onSelectEndpoint?: (id: string) => void;
} = {}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>Delivery actions</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel>Endpoint</DropdownMenuLabel>
        <DropdownMenuRadioGroup value="ep_1" onValueChange={onSelectEndpoint}>
          <DropdownMenuRadioItem value="ep_1">orders-service</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="ep_2">billing-service</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onReplay}>Replay delivery</DropdownMenuItem>
        <DropdownMenuItem disabled>Export (Phase 6)</DropdownMenuItem>
        <DropdownMenuItem tone="danger" onSelect={onDelete}>
          Delete endpoint
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  const trigger = screen.getByRole("button", { name: "Delivery actions" });
  await user.click(trigger);
  expect(await screen.findByRole("menu")).toBeInTheDocument();
  return trigger;
}

describe("DropdownMenu", () => {
  it("opens from its trigger", async () => {
    const user = userEvent.setup();
    render(<Example />);

    const trigger = await openMenu(user);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("menuitem", { name: "Replay delivery" })).toBeInTheDocument();
  });

  /** Radix already wires this; the test is here so a future skin cannot break it. */
  it("names the surface after the trigger that opened it", async () => {
    const user = userEvent.setup();
    render(<Example />);

    await openMenu(user);

    expect(screen.getByRole("menu", { name: "Delivery actions" })).toBeInTheDocument();
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    render(<Example />);

    const trigger = await openMenu(user);
    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it("runs an item's onSelect and closes", async () => {
    const onReplay = vi.fn();
    const user = userEvent.setup();
    render(<Example onReplay={onReplay} />);

    await openMenu(user);
    await user.click(screen.getByRole("menuitem", { name: "Replay delivery" }));

    expect(onReplay).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  });

  it("marks a disabled item as such and leaves it inert", async () => {
    const user = userEvent.setup();
    render(<Example />);

    await openMenu(user);
    const disabled = screen.getByRole("menuitem", { name: "Export (Phase 6)" });

    expect(disabled).toHaveAttribute("aria-disabled", "true");

    await user.click(disabled);
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  /** The indicator is baked into the primitive, so a caller cannot ship an unmarked radio group. */
  it("shows which radio item is checked", async () => {
    const user = userEvent.setup();
    render(<Example />);

    await openMenu(user);

    expect(screen.getByRole("menuitemradio", { name: "orders-service" })).toBeChecked();
    expect(screen.getByRole("menuitemradio", { name: "billing-service" })).not.toBeChecked();
  });

  it("reports the picked radio value", async () => {
    const onSelectEndpoint = vi.fn();
    const user = userEvent.setup();
    render(<Example onSelectEndpoint={onSelectEndpoint} />);

    await openMenu(user);
    await user.click(screen.getByRole("menuitemradio", { name: "billing-service" }));

    expect(onSelectEndpoint).toHaveBeenCalledWith("ep_2");
  });

  it("moves through items with the arrow keys", async () => {
    const user = userEvent.setup();
    render(<Example />);

    const trigger = screen.getByRole("button", { name: "Delivery actions" });
    trigger.focus();
    await user.keyboard("{Enter}");

    expect(await screen.findByRole("menu")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("menuitemradio", { name: "orders-service" })).toHaveFocus(),
    );

    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitemradio", { name: "billing-service" })).toHaveFocus();
  });

  it.each(["dark", "light"] as const)(
    "has no axe violations while open in the %s theme",
    async (theme) => {
      const restore = withTheme(theme);
      const user = userEvent.setup();
      render(<Example />);
      await openMenu(user);

      // The surface is portalled to <body>, so the render container would not
      // contain it — the whole document is the only honest scope here.
      await expectNoAxeViolations(document.body, OVERLAY_AXE);
      restore();
    },
  );
});
