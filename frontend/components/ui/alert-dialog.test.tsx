import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogTrigger,
} from "./alert-dialog";
import { Button } from "./button";

/**
 * The contract under test is the *interruption*: urgent role, focus on the safe
 * answer, no way out that is not one of the two footer controls. Everything the
 * ordinary dialog already proves (portal, title wiring) is asserted only where
 * the alert variant could regress it.
 */

const DESCRIPTION = "Each replay clones the message into a brand-new delivery.";

function Example({ onAction = () => undefined }: { onAction?(): void } = {}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button>Replay delivery</Button>
      </AlertDialogTrigger>
      <AlertDialogContent
        title="Replay this delivery?"
        description={DESCRIPTION}
        action={
          <AlertDialogAction asChild>
            <Button onClick={onAction}>Replay</Button>
          </AlertDialogAction>
        }
      >
        <p>dlv_9f2c41</p>
      </AlertDialogContent>
    </AlertDialog>
  );
}

describe("AlertDialog", () => {
  it("opens from its trigger as an alertdialog, named and described", async () => {
    render(<Example />);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Replay delivery" }));

    const dialog = screen.getByRole("alertdialog", { name: "Replay this delivery?" });
    expect(dialog).toHaveAccessibleDescription(DESCRIPTION);
  });

  /**
   * Radix's default, asserted so a refactor cannot lose it: the key someone
   * presses when startled must land on the answer that does nothing.
   */
  it("gives initial focus to Cancel, not to the action", async () => {
    render(<Example />);
    await userEvent.click(screen.getByRole("button", { name: "Replay delivery" }));

    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  });

  it("cancels on Escape and returns focus to the trigger", async () => {
    render(<Example />);
    const trigger = screen.getByRole("button", { name: "Replay delivery" });

    await userEvent.click(trigger);
    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  /**
   * The difference from `Dialog`: clicking away is not an answer. `fireEvent`
   * rather than `userEvent`, because Radix sets `pointer-events: none` on the
   * page behind the dialog and userEvent refuses to click through it — which is
   * itself half the assertion; the raw event covers the dismissal logic.
   */
  it("stays open when the pointer lands outside it", async () => {
    render(<Example />);
    await userEvent.click(screen.getByRole("button", { name: "Replay delivery" }));

    fireEvent.pointerDown(document.body);
    fireEvent.pointerUp(document.body);

    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("closes from the always-rendered Cancel without firing the action", async () => {
    const onAction = vi.fn();
    render(<Example onAction={onAction} />);
    await userEvent.click(screen.getByRole("button", { name: "Replay delivery" }));

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(onAction).not.toHaveBeenCalled();
  });

  it("fires the caller's action and closes when it is a Radix Action", async () => {
    const onAction = vi.fn();
    render(<Example onAction={onAction} />);
    await userEvent.click(screen.getByRole("button", { name: "Replay delivery" }));

    await userEvent.click(screen.getByRole("button", { name: "Replay" }));

    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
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
