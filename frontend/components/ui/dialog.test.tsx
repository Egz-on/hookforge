import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { Dialog, DialogClose, DialogContent, DialogTrigger, type DialogSize } from "./dialog";

const SIZES: DialogSize[] = ["sm", "md", "lg"];
const DESCRIPTION = "The endpoint receives an identical payload.";

function Example({
  size = "md",
  dismissable = true,
  // `null` rather than `undefined`: a default parameter would swallow the
  // latter and silently keep the description this case is meant to drop.
  description = DESCRIPTION,
}: {
  size?: DialogSize;
  dismissable?: boolean;
  description?: string | null;
} = {}) {
  return (
    <Dialog>
      <DialogTrigger>Replay delivery</DialogTrigger>
      <DialogContent
        title="Replay delivery"
        description={description ?? undefined}
        size={size}
        dismissable={dismissable}
        footer={<DialogClose>Cancel</DialogClose>}
      >
        <p>dlv_9f2c41</p>
      </DialogContent>
    </Dialog>
  );
}

describe("Dialog", () => {
  it("opens from its trigger", async () => {
    render(<Example />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Replay delivery" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("takes its accessible name from the title and its description from Radix's Description", async () => {
    render(<Example />);
    await userEvent.click(screen.getByRole("button", { name: "Replay delivery" }));

    const dialog = screen.getByRole("dialog", { name: "Replay delivery" });
    expect(dialog).toHaveAccessibleDescription(DESCRIPTION);
  });

  it("omits aria-describedby when there is no description", async () => {
    render(<Example description={null} />);
    await userEvent.click(screen.getByRole("button", { name: "Replay delivery" }));

    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-describedby");
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    render(<Example />);
    const trigger = screen.getByRole("button", { name: "Replay delivery" });

    await userEvent.click(trigger);
    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("closes from the close button, which carries an accessible name", async () => {
    render(<Example />);
    await userEvent.click(screen.getByRole("button", { name: "Replay delivery" }));

    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("drops the close button and ignores Escape when not dismissable", async () => {
    render(<Example dismissable={false} />);
    await userEvent.click(screen.getByRole("button", { name: "Replay delivery" }));

    expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each(SIZES)("renders the %s size", async (size) => {
    render(<Example size={size} />);
    await userEvent.click(screen.getByRole("button", { name: "Replay delivery" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { baseElement } = render(<Example />);
    await userEvent.click(screen.getByRole("button", { name: "Replay delivery" }));

    // The content is portalled out of the render container, so the whole
    // document is the fragment under test.
    await expectNoAxeViolations(baseElement);
    restore();
  });
});
