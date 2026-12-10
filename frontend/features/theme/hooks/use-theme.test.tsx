import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { THEME_STORAGE_KEY } from "../theme-script";

import { ThemeProvider, useTheme } from "./use-theme";

/**
 * C4: which theme switches crossfade. jsdom has no View Transitions API, so
 * `startViewTransition` is stubbed to run its update synchronously, the way
 * the browser runs it a frame later. What the crossfade looks like belongs to
 * the e2e and headless probes.
 */
const wrapper = ({ children }: { children: ReactNode }) => (
  <ThemeProvider>{children}</ThemeProvider>
);

let startViewTransition: ReturnType<typeof vi.fn>;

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
  localStorage.setItem(THEME_STORAGE_KEY, "light");
  document.documentElement.dataset.theme = "light";
  startViewTransition = vi.fn((update: () => void) => {
    update();
    return {} as ViewTransition;
  });
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: startViewTransition,
  });
  setReducedMotion(false);
});

afterEach(() => {
  localStorage.clear();
  Reflect.deleteProperty(document, "startViewTransition");
  vi.restoreAllMocks();
});

describe("theme switching", () => {
  it("crossfades a pointer toggle, with the new theme already stamped inside the update", () => {
    const { result } = renderHook(() => useTheme(), { wrapper });

    act(() => result.current.toggleTheme());

    expect(startViewTransition).toHaveBeenCalledOnce();
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(result.current.resolvedTheme).toBe("dark");
  });

  it("switches instantly when the caller asks (keyboard)", () => {
    const { result } = renderHook(() => useTheme(), { wrapper });

    act(() => result.current.toggleTheme({ instant: true }));

    expect(startViewTransition).not.toHaveBeenCalled();
    expect(result.current.resolvedTheme).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("switches instantly under reduced motion", () => {
    setReducedMotion(true);
    const { result } = renderHook(() => useTheme(), { wrapper });

    act(() => result.current.toggleTheme());

    expect(startViewTransition).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("does not crossfade a choice that shows the same theme", () => {
    const { result } = renderHook(() => useTheme(), { wrapper });

    act(() => result.current.setTheme("light"));

    expect(startViewTransition).not.toHaveBeenCalled();
  });

  it("still switches where the browser has no view transitions", () => {
    Reflect.deleteProperty(document, "startViewTransition");
    const { result } = renderHook(() => useTheme(), { wrapper });

    act(() => result.current.toggleTheme());

    expect(result.current.resolvedTheme).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});
