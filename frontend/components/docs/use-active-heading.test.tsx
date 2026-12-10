import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { nextActiveHeading, useActiveHeading } from "./use-active-heading";

const IDS = ["intro", "auth", "retries"] as const;

/** An entry whose top is below the reading band — it exited downwards. */
function exitedDown(id: string) {
  return { id, isIntersecting: false, top: 320 };
}

describe("nextActiveHeading", () => {
  it("activates an entry that intersects the reading band", () => {
    expect(nextActiveHeading(IDS, "intro", { id: "auth", isIntersecting: true, top: 10 })).toBe(
      "auth",
    );
  });

  it("hands off to the previous id when the current entry exits downward", () => {
    expect(nextActiveHeading(IDS, "auth", exitedDown("auth"))).toBe("intro");
  });

  it("clears to null when the first id exits downward", () => {
    expect(nextActiveHeading(IDS, "intro", exitedDown("intro"))).toBeNull();
  });

  it("ignores a non-current entry exiting", () => {
    expect(nextActiveHeading(IDS, "retries", exitedDown("auth"))).toBe("retries");
  });

  it("keeps the current heading when it exits upward", () => {
    expect(nextActiveHeading(IDS, "auth", { id: "auth", isIntersecting: false, top: -40 })).toBe(
      "auth",
    );
  });
});

/**
 * jsdom ships no IntersectionObserver (and `tests/setup.ts` stubs none), so the
 * hook is driven through a stub class that captures the callback and lets the
 * test fire synthetic entries against real DOM nodes.
 */
class StubIntersectionObserver {
  static instances: StubIntersectionObserver[] = [];

  readonly observed: Element[] = [];
  disconnected = false;

  constructor(readonly callback: IntersectionObserverCallback) {
    StubIntersectionObserver.instances.push(this);
  }

  observe(target: Element) {
    this.observed.push(target);
  }

  unobserve() {}

  disconnect() {
    this.disconnected = true;
  }
}

describe("useActiveHeading", () => {
  const originalObserver = Object.getOwnPropertyDescriptor(globalThis, "IntersectionObserver");
  let headings: HTMLElement[] = [];

  beforeEach(() => {
    StubIntersectionObserver.instances = [];
    Object.defineProperty(globalThis, "IntersectionObserver", {
      configurable: true,
      writable: true,
      value: StubIntersectionObserver,
    });

    headings = IDS.map((id) => {
      const heading = document.createElement("h2");
      heading.id = id;
      heading.textContent = id;
      document.body.append(heading);
      return heading;
    });
  });

  afterEach(() => {
    if (originalObserver)
      Object.defineProperty(globalThis, "IntersectionObserver", originalObserver);
    else delete (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;

    headings.forEach((heading) => heading.remove());
    headings = [];
  });

  function observer(): StubIntersectionObserver {
    const instance = StubIntersectionObserver.instances.at(-1);
    if (!instance) throw new Error("the hook created no IntersectionObserver");
    return instance;
  }

  function fire(entries: { id: string; isIntersecting: boolean; top: number }[]) {
    const instance = observer();
    act(() => {
      instance.callback(
        entries.map(
          (entry) =>
            ({
              target: document.getElementById(entry.id)!,
              isIntersecting: entry.isIntersecting,
              boundingClientRect: { top: entry.top },
            }) as unknown as IntersectionObserverEntry,
        ),
        instance as unknown as IntersectionObserver,
      );
    });
  }

  it("starts with no active heading and observes every matching DOM node", () => {
    const { result } = renderHook(() => useActiveHeading(IDS));

    expect(result.current).toBeNull();
    expect(observer().observed).toEqual(headings);
  });

  it("activates a heading when it crosses into the reading band", () => {
    const { result } = renderHook(() => useActiveHeading(IDS));

    fire([{ id: "auth", isIntersecting: true, top: 12 }]);

    expect(result.current).toBe("auth");
  });

  it("hands the active section back to the previous heading on scroll-up", () => {
    const { result } = renderHook(() => useActiveHeading(IDS));

    fire([{ id: "auth", isIntersecting: true, top: 12 }]);
    fire([{ id: "auth", isIntersecting: false, top: 320 }]);

    expect(result.current).toBe("intro");
  });

  it("processes a batch of entries in order", () => {
    const { result } = renderHook(() => useActiveHeading(IDS));

    fire([
      { id: "intro", isIntersecting: true, top: 8 },
      { id: "auth", isIntersecting: true, top: 40 },
    ]);

    expect(result.current).toBe("auth");
  });

  it("disconnects the observer on unmount", () => {
    const { unmount } = renderHook(() => useActiveHeading(IDS));

    unmount();

    expect(observer().disconnected).toBe(true);
  });

  it("creates no observer when none of the ids exist in the document", () => {
    headings.forEach((heading) => heading.remove());

    const { result } = renderHook(() => useActiveHeading(IDS));

    expect(result.current).toBeNull();
    expect(StubIntersectionObserver.instances).toHaveLength(0);
  });
});
