import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import type { Delivery, Endpoint } from "@/lib/domain/types";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { ReplayConfirmDialog } from "./replay-confirm-dialog";

const ENDPOINT: Endpoint = {
  id: "6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5",
  url: "https://api.acme.example/hooks/orders",
  eventTypes: ["order.created"],
  isActive: true,
  failureCount: 0,
  createdAt: new Date("2026-05-02T11:20:04.000Z"),
};

const DELIVERY: Delivery = {
  id: "a41f7d06-3b58-4e29-8fc4-1d2e6b90a573",
  endpointId: ENDPOINT.id,
  messageId: "e8f26b03-9d47-4c15-a3b8-72d0e61f9c4a",
  state: "dead_letter",
  attemptCount: 6,
  lastHttpStatus: 500,
  lastLatencyMs: 9987,
  nextRetryAt: null,
  completedAt: new Date("2026-07-21T08:52:11.007Z"),
};

/**
 * The component is controlled, so the harness plays the screen: a trigger
 * button that arms the delivery, `onCancel` that drops it. That is also what
 * lets the focus-restore case exist — Radix returns focus to whatever opened
 * the dialog, and only a real opener can receive it.
 */
function Example({
  onConfirm = vi.fn(),
  endpoint = ENDPOINT,
  pending = false,
}: {
  onConfirm?(): void;
  endpoint?: Endpoint | null;
  pending?: boolean;
} = {}) {
  const [delivery, setDelivery] = useState<Delivery | null>(null);

  return (
    <>
      <button onClick={() => setDelivery(DELIVERY)}>Open replay</button>
      <ReplayConfirmDialog
        delivery={delivery}
        endpoint={endpoint}
        pending={pending}
        onCancel={() => setDelivery(null)}
        onConfirm={onConfirm}
      />
    </>
  );
}

async function open() {
  await userEvent.click(screen.getByRole("button", { name: "Open replay" }));
  return screen.getByRole("alertdialog", { name: "Replay this delivery?" });
}

describe("ReplayConfirmDialog", () => {
  it("states the clone semantics before asking for a decision", async () => {
    render(<Example />);
    const dialog = await open();

    expect(dialog).toHaveAccessibleDescription(/Replaying twice delivers twice/);
  });

  it("names the delivery and its destination", async () => {
    render(<Example />);
    await open();

    expect(screen.getByText("a41f7d06")).toBeInTheDocument();
    expect(screen.getByText(ENDPOINT.url)).toBeInTheDocument();
  });

  it("falls back to the endpoint id when the endpoint is gone", async () => {
    render(<Example endpoint={null} />);
    await open();

    expect(screen.getByText("6f1c9a2e")).toBeInTheDocument();
  });

  it("fires onConfirm and leaves closing to the caller", async () => {
    const onConfirm = vi.fn();
    render(<Example onConfirm={onConfirm} />);
    await open();

    await userEvent.click(screen.getByRole("button", { name: "Replay" }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    // A plain Button, not a Radix Action: the dialog must be able to outlive
    // the click so a pending state can show. The harness never cleared its
    // delivery, so the dialog is still up.
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("cancels back to the opener with focus restored", async () => {
    render(<Example />);
    await open();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open replay" })).toHaveFocus();
  });

  it("cancels on Escape too", async () => {
    render(<Example />);
    await open();

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("marks the confirming control busy while a replay is in flight", async () => {
    render(<Example pending />);
    await open();

    const replayButton = screen.getByRole("button", { name: /Replay/ });
    expect(replayButton).toBeDisabled();
    expect(replayButton).toHaveAttribute("aria-busy", "true");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { baseElement } = render(<Example />);
    await open();

    await expectNoAxeViolations(baseElement);
    restore();
  });
});
