import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DURATION, EASE_OUT } from "@/components/ui/motion";

import { useRouteFade } from "./use-route-fade";

/**
 * jsdom has no Web Animations API, so `animate` is stubbed on the one element
 * the hook targets. That is the contract under test: which navigations call it
 * and with what. What the browser makes of the call belongs to the e2e suite.
 */
let main: HTMLElement;
let animate: ReturnType<typeof vi.fn>;

function setReducedMotion(reduce: boolean) {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: reduce && query.includes("reduce"),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
}

beforeEach(() => {
  main = document.createElement("main");
  main.id = "main";
  animate = vi.fn(() => ({ cancel: vi.fn() }));
  (main as unknown as { animate: unknown }).animate = animate;
  document.body.append(main);
  setReducedMotion(false);
});

afterEach(() => {
  main.remove();
  vi.restoreAllMocks();
});

describe("useRouteFade", () => {
  it("does not fade the first render", () => {
    renderHook(() => useRouteFade("/deliveries"));
    expect(animate).not.toHaveBeenCalled();
  });

  it("fades #main in on a pointer navigation, opacity only", () => {
    const { rerender } = renderHook(({ path }) => useRouteFade(path), {
      initialProps: { path: "/deliveries" },
    });
    document.dispatchEvent(new Event("pointerdown"));
    rerender({ path: "/endpoints" });

    expect(animate).toHaveBeenCalledOnce();
    expect(animate).toHaveBeenCalledWith([{ opacity: 0 }, { opacity: 1 }], {
      duration: DURATION.fast,
      easing: EASE_OUT,
    });
  });

  it("stays still on a keyboard navigation", () => {
    const { rerender } = renderHook(({ path }) => useRouteFade(path), {
      initialProps: { path: "/deliveries" },
    });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    rerender({ path: "/endpoints" });

    expect(animate).not.toHaveBeenCalled();
  });

  it("stays still under reduced motion", () => {
    setReducedMotion(true);
    const { rerender } = renderHook(({ path }) => useRouteFade(path), {
      initialProps: { path: "/deliveries" },
    });
    document.dispatchEvent(new Event("pointerdown"));
    rerender({ path: "/endpoints" });

    expect(animate).not.toHaveBeenCalled();
  });

  it("cancels an in-flight fade before starting the next", () => {
    const cancel = vi.fn();
    animate.mockReturnValue({ cancel });
    const { rerender } = renderHook(({ path }) => useRouteFade(path), {
      initialProps: { path: "/a" },
    });
    document.dispatchEvent(new Event("pointerdown"));
    rerender({ path: "/b" });
    rerender({ path: "/c" });

    expect(cancel).toHaveBeenCalledOnce();
    expect(animate).toHaveBeenCalledTimes(2);
  });
});
