import { render, screen } from "@testing-library/react";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Module = typeof import("./use-persisted-preference");

const KEY = "hf.test-preference";
type Choice = "a" | "b";

function isChoice(value: string | null): value is Choice {
  return value === "a" || value === "b";
}

let usePersistedPreference: Module["usePersistedPreference"];
let writePreference: Module["writePreference"];

beforeEach(async () => {
  // The override map is module-scoped on purpose (see the denied-write test), so
  // only a fresh module guarantees one case cannot colour the next.
  vi.resetModules();
  ({ usePersistedPreference, writePreference } = await import("./use-persisted-preference"));
});

function Probe() {
  const [choice, setChoice] = usePersistedPreference<Choice>(KEY, isChoice, "a");
  return (
    <button type="button" onClick={() => setChoice(choice === "a" ? "b" : "a")}>
      {choice}
    </button>
  );
}

describe("usePersistedPreference", () => {
  it("falls back when nothing is stored", () => {
    render(<Probe />);
    expect(screen.getByRole("button")).toHaveTextContent("a");
  });

  it("reads the stored value on the very first render, not in an effect", () => {
    localStorage.setItem(KEY, "b");

    render(<Probe />);

    // No `await`, no act() flush: if this needed an effect it would still say "a"
    // here and correct itself a paint later — which is the flicker the hook exists
    // to avoid.
    expect(screen.getByRole("button")).toHaveTextContent("b");
  });

  it("ignores a stored value the validator rejects", () => {
    localStorage.setItem(KEY, "not-a-choice");

    render(<Probe />);
    expect(screen.getByRole("button")).toHaveTextContent("a");
  });

  it("persists a change", () => {
    render(<Probe />);

    act(() => screen.getByRole("button").click());

    expect(screen.getByRole("button")).toHaveTextContent("b");
    expect(localStorage.getItem(KEY)).toBe("b");
  });

  /**
   * Private mode, or a cookie-blocking extension: the write throws. The control
   * still has to work for the rest of the session — a toggle that silently stops
   * toggling is worse than one that forgets.
   */
  it("still changes when storage refuses the write", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });

    render(<Probe />);
    act(() => screen.getByRole("button").click());

    expect(screen.getByRole("button")).toHaveTextContent("b");
    setItem.mockRestore();
  });

  /** Another tab is the same user changing the same preference. */
  it("follows a write from another tab", () => {
    render(<Probe />);

    act(() => {
      localStorage.setItem(KEY, "b");
      window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: "b" }));
    });

    expect(screen.getByRole("button")).toHaveTextContent("b");
  });

  it("ignores a storage event for a different key", () => {
    render(<Probe />);

    act(() => {
      localStorage.setItem("hf.unrelated", "b");
      window.dispatchEvent(new StorageEvent("storage", { key: "hf.unrelated", newValue: "b" }));
    });

    expect(screen.getByRole("button")).toHaveTextContent("a");
  });

  /** Two components on one key must not disagree about what it says. */
  it("repaints every subscriber, not only the one that wrote", () => {
    render(
      <>
        <Probe />
        <Probe />
      </>,
    );

    act(() => writePreference(KEY, "b"));

    for (const button of screen.getAllByRole("button")) {
      expect(button).toHaveTextContent("b");
    }
  });
});
