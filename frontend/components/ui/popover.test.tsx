import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { Button } from "./button";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "./popover";

function FilterPopover() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost">Filter deliveries</Button>
      </PopoverTrigger>
      <PopoverContent>
        <p>Narrow the stream to a single endpoint.</p>
        <PopoverClose asChild>
          <Button size="sm">Apply</Button>
        </PopoverClose>
      </PopoverContent>
    </Popover>
  );
}

async function openPopover(user: ReturnType<typeof userEvent.setup>) {
  const trigger = screen.getByRole("button", { name: "Filter deliveries" });
  await user.click(trigger);
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
  return trigger;
}

describe("Popover", () => {
  it("opens from its trigger", async () => {
    const user = userEvent.setup();
    render(<FilterPopover />);

    const trigger = await openPopover(user);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Narrow the stream to a single endpoint.")).toBeInTheDocument();
  });

  /** Radix gives the surface `role="dialog"` but no name; the trigger supplies it. */
  it("names the surface after the trigger that opened it", async () => {
    const user = userEvent.setup();
    render(<FilterPopover />);

    await openPopover(user);

    expect(screen.getByRole("dialog", { name: "Filter deliveries" })).toBeInTheDocument();
  });

  it("lets a caller override the borrowed name", async () => {
    const user = userEvent.setup();
    render(
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="ghost">Filter deliveries</Button>
        </PopoverTrigger>
        <PopoverContent aria-label="Delivery filters">
          <p>Narrow the stream to a single endpoint.</p>
        </PopoverContent>
      </Popover>,
    );

    await openPopover(user);

    expect(screen.getByRole("dialog", { name: "Delivery filters" })).toBeInTheDocument();
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    render(<FilterPopover />);

    const trigger = await openPopover(user);
    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it("closes on an outside click", async () => {
    const user = userEvent.setup();
    render(
      <>
        <FilterPopover />
        <button type="button">Elsewhere</button>
      </>,
    );

    await openPopover(user);
    await user.click(screen.getByRole("button", { name: "Elsewhere" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("closes from a PopoverClose action inside the surface", async () => {
    const user = userEvent.setup();
    render(<FilterPopover />);

    await openPopover(user);
    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it.each(["dark", "light"] as const)(
    "has no axe violations while open in the %s theme",
    async (theme) => {
      const restore = withTheme(theme);
      const user = userEvent.setup();
      render(<FilterPopover />);
      await openPopover(user);

      // The surface is portalled to <body>, so the render container would not
      // contain it — the whole document is the only honest scope here.
      await expectNoAxeViolations(document.body);
      restore();
    },
  );
});
