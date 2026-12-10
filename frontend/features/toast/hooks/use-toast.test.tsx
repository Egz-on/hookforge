import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { ToastProvider } from "../providers/toast-provider";

import { useToast } from "./use-toast";

function Trigger() {
  const toast = useToast();
  return (
    <button
      type="button"
      onClick={() =>
        toast({
          tone: "success",
          title: "Delivery replayed",
          description: "dlv_9f2c41 was re-sent.",
        })
      }
    >
      Replay
    </button>
  );
}

describe("useToast", () => {
  // jsdom ships no pointer-capture API and Radix's swipe handler probes it on
  // every pointer-down inside a toast.
  beforeAll(() => {
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.setPointerCapture ??= () => {};
    Element.prototype.releasePointerCapture ??= () => {};
  });

  it("renders an announced toast when called", async () => {
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );

    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Replay" }));

    expect(screen.getByRole("listitem")).toHaveTextContent("Delivery replayed");

    const liveRegion = await screen.findByRole("status");
    await waitFor(() => expect(liveRegion).toHaveTextContent("Delivery replayed"));
  });

  it("queues each call separately", async () => {
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Replay" }));
    await userEvent.click(screen.getByRole("button", { name: "Replay" }));

    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("drops a toast from the queue when it is dismissed", async () => {
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Replay" }));
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));

    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("throws a named error when used outside the provider", () => {
    // React logs the boundary-less throw; the assertion is the throw itself.
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => render(<Trigger />)).toThrow(/useToast must be used inside <ToastProvider>/);

    consoleError.mockRestore();
  });
});
