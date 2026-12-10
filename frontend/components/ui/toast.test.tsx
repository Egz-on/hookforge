import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import {
  Toast,
  ToastPrimitiveProvider,
  ToastViewport,
  type ToastProps,
  type ToastTone,
} from "./toast";

const TONE_LABEL: Record<ToastTone, string> = {
  success: "Success",
  error: "Error",
  info: "Information",
};
const TONES = Object.keys(TONE_LABEL) as ToastTone[];

function Example(props: Partial<ToastProps> = {}) {
  return (
    <ToastPrimitiveProvider swipeDirection="right">
      <button type="button">Outside</button>
      <Toast
        open
        duration={Infinity}
        title="Delivery replayed"
        description="dlv_9f2c41 was re-sent."
        {...props}
      />
      <ToastViewport />
    </ToastPrimitiveProvider>
  );
}

describe("Toast", () => {
  // jsdom ships no pointer-capture API and Radix's swipe handler probes it on
  // every pointer-down inside a toast.
  beforeAll(() => {
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.setPointerCapture ??= () => {};
    Element.prototype.releasePointerCapture ??= () => {};
  });

  it("renders its title and description in the viewport", () => {
    render(<Example />);

    const toast = screen.getByRole("listitem");
    expect(toast).toHaveTextContent("Delivery replayed");
    expect(toast).toHaveTextContent("dlv_9f2c41 was re-sent.");
  });

  it("is announced through a live region", async () => {
    render(<Example />);

    // Radix announces from a dedicated `role="status"` region rather than from
    // the toast itself, so the text is read even though the toast is portalled.
    // Its content lands a frame later, which is the point — the region exists
    // before the text so assistive tech has something to observe.
    const liveRegion = await screen.findByRole("status");
    await waitFor(() => expect(liveRegion).toHaveTextContent("Delivery replayed"));
  });

  it.each(TONES)("renders the %s tone with a text label, not just a colour", (tone) => {
    render(<Example tone={tone} />);
    expect(screen.getByRole("listitem")).toHaveTextContent(TONE_LABEL[tone]);
  });

  it("dismisses from the close button", async () => {
    const onOpenChange = vi.fn();
    render(<Example onOpenChange={onOpenChange} />);

    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("closes itself once its duration elapses", () => {
    vi.useFakeTimers();
    const onOpenChange = vi.fn();
    render(<Example duration={3000} onOpenChange={onOpenChange} />);

    act(() => vi.advanceTimersByTime(2500));
    expect(onOpenChange).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1000));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    vi.useRealTimers();
  });

  it("does not take focus from the page", async () => {
    render(<Example />);
    const outside = screen.getByRole("button", { name: "Outside" });
    outside.focus();

    // A toast interrupts, it does not seize: the viewport is reachable on
    // demand (Radix's F8 hotkey and tab proxies) and traps nothing.
    await userEvent.click(outside);
    expect(outside).toHaveFocus();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { baseElement } = render(<Example />);

    await expectNoAxeViolations(baseElement);
    restore();
  });
});
