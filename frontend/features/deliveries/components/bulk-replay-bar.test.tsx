import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import type { BulkReplayOutcome } from "../hooks/use-bulk-replay";

import { BulkReplayBar } from "./bulk-replay-bar";

const MIXED_OUTCOMES: readonly BulkReplayOutcome[] = [
  { deliveryId: "a", result: "replayed" },
  { deliveryId: "b", result: "replayed" },
  { deliveryId: "c", result: "replayed" },
  { deliveryId: "d", result: "not_replayable" },
];

function renderBar(overrides: Partial<Parameters<typeof BulkReplayBar>[0]> = {}) {
  const onReplayAll = vi.fn();
  const onClear = vi.fn();
  render(
    <BulkReplayBar
      count={3}
      onReplayAll={onReplayAll}
      onClear={onClear}
      progress={null}
      outcomes={[]}
      {...overrides}
    />,
  );
  return { onReplayAll, onClear };
}

describe("BulkReplayBar", () => {
  it("counts the selection and offers the batch action", async () => {
    const { onReplayAll } = renderBar();

    expect(screen.getByText(/deliveries selected/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Replay 3 deliveries" }));

    expect(onReplayAll).toHaveBeenCalledTimes(1);
  });

  it("speaks in the singular for a single selection", () => {
    renderBar({ count: 1 });

    expect(screen.getByText(/delivery selected/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replay 1 delivery" })).toBeInTheDocument();
  });

  it("clears the selection on request", async () => {
    const { onClear } = renderBar();

    await userEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(onClear).toHaveBeenCalledTimes(1);
  });

  /** `done + 1` is the item under way — "1 of 5" while one has settled reads as stuck. */
  it("announces live progress through a status region", () => {
    renderBar({ count: 5, progress: { done: 1, total: 5 } });

    expect(screen.getByRole("status")).toHaveTextContent("Replaying 2 of 5…");
    expect(screen.getByRole("button", { name: /Replay 5 deliveries/ })).toBeDisabled();
  });

  it("summarises the outcomes once the run is finished", () => {
    renderBar({ count: 0, progress: { done: 4, total: 4 }, outcomes: MIXED_OUTCOMES });

    expect(screen.getByRole("status")).toHaveTextContent("Replayed 3 of 4 · 1 not replayable");
  });

  it("offers Done after a run, wired to the same clear", async () => {
    const { onClear } = renderBar({
      count: 0,
      progress: { done: 4, total: 4 },
      outcomes: MIXED_OUTCOMES,
    });

    await userEvent.click(screen.getByRole("button", { name: "Done" }));

    expect(onClear).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /Replay/ })).not.toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <BulkReplayBar
        count={2}
        onReplayAll={vi.fn()}
        onClear={vi.fn()}
        progress={null}
        outcomes={[]}
      />,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
