import { act, render, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { CommandRegistryProvider } from "../providers/command-registry-provider";

import {
  useCommandRegistry,
  useRegisterCommands,
  type CommandRegistration,
} from "./use-command-registry";

function Wrapper({ children }: { children: ReactNode }) {
  return <CommandRegistryProvider>{children}</CommandRegistryProvider>;
}

const NOOP = () => {};

describe("useCommandRegistry", () => {
  it("refuses a null context rather than rendering a palette with nothing in it", () => {
    // React logs the throw the way an error boundary would have reported it. The
    // assertion is that the hook fails loudly, not that the console stays clean.
    const quiet = vi.spyOn(console, "error").mockImplementation(NOOP);

    expect(() => renderHook(() => useCommandRegistry())).toThrow(/CommandRegistryProvider/);

    quiet.mockRestore();
  });

  it("starts empty and closed", () => {
    const { result } = renderHook(() => useCommandRegistry(), { wrapper: Wrapper });

    expect(result.current.commands).toEqual([]);
    expect(result.current.open).toBe(false);
  });

  it("removes exactly the batch its thunk came from", () => {
    const { result } = renderHook(() => useCommandRegistry(), { wrapper: Wrapper });

    let dropNav = NOOP;
    act(() => {
      dropNav = result.current.register([{ id: "nav.home", label: "Home", run: NOOP }]);
      result.current.register([{ id: "session.logout", label: "Log out", run: NOOP }]);
    });

    expect(result.current.commands.map((command) => command.id)).toEqual([
      "nav.home",
      "session.logout",
    ]);

    act(() => dropNav());

    expect(result.current.commands.map((command) => command.id)).toEqual(["session.logout"]);
  });

  it("lets the later registration of an id win without moving its row", () => {
    const { result } = renderHook(() => useCommandRegistry(), { wrapper: Wrapper });

    act(() => {
      result.current.register([
        { id: "theme", label: "Toggle theme", run: NOOP },
        { id: "logout", label: "Log out", run: NOOP },
      ]);
      result.current.register([{ id: "theme", label: "Switch to light", run: NOOP }]);
    });

    expect(result.current.commands.map((command) => command.label)).toEqual([
      "Switch to light",
      "Log out",
    ]);
  });

  it("keeps a caller's later mutation of its own array out of the palette", () => {
    const { result } = renderHook(() => useCommandRegistry(), { wrapper: Wrapper });
    const batch: CommandRegistration[] = [{ id: "nav.home", label: "Home", run: NOOP }];

    act(() => {
      result.current.register(batch);
    });
    batch.push({ id: "smuggled", label: "Smuggled", run: NOOP });

    expect(result.current.commands).toHaveLength(1);
  });
});

describe("useRegisterCommands", () => {
  it("does not re-register when a caller passes a fresh array literal every render", () => {
    const { result, rerender } = renderHook(
      () => {
        const registry = useCommandRegistry();
        useRegisterCommands([{ id: "nav.home", label: "Home", run: NOOP }]);
        return registry;
      },
      { wrapper: Wrapper },
    );

    const first = result.current.commands;
    expect(first).toHaveLength(1);

    rerender();
    rerender();

    // Identity, not contents: re-registering replaces the batch, which produces
    // a new array — the cheapest possible proof that the effect stayed asleep.
    expect(result.current.commands).toBe(first);
  });

  it("re-registers when something the palette renders actually changed", () => {
    const { result, rerender } = renderHook(
      ({ disabled }: { disabled: boolean }) => {
        const registry = useCommandRegistry();
        useRegisterCommands([{ id: "nav.home", label: "Home", disabled, run: NOOP }]);
        return registry;
      },
      { wrapper: Wrapper, initialProps: { disabled: false } },
    );

    rerender({ disabled: true });

    expect(result.current.commands[0]?.disabled).toBe(true);
  });

  it("runs the newest closure, not the one captured when the set last changed", () => {
    const ran: string[] = [];
    const { result, rerender } = renderHook(
      ({ tag }: { tag: string }) => {
        const registry = useCommandRegistry();
        useRegisterCommands([{ id: "nav.home", label: "Home", run: () => ran.push(tag) }]);
        return registry;
      },
      { wrapper: Wrapper, initialProps: { tag: "first" } },
    );

    // Only `run` changed, so the signature did not — this is precisely the render
    // whose closure a naive `[commands]` effect would have stranded.
    rerender({ tag: "second" });
    act(() => result.current.commands[0]?.run());

    expect(ran).toEqual(["second"]);
  });

  it("takes its commands back down when the caller unmounts", () => {
    // Read through the DOM rather than a captured `result`, because the point of
    // this one is that two *siblings* share a registry — which `renderHook`,
    // being a single hook in a single tree, cannot express.
    function Palette() {
      const { commands } = useCommandRegistry();
      return (
        <ul>
          {commands.map((command) => (
            <li key={command.id}>{command.label}</li>
          ))}
        </ul>
      );
    }

    function Screen() {
      useRegisterCommands([{ id: "delivery.replay", label: "Replay delivery", run: NOOP }]);
      return null;
    }

    function Tree({ screenMounted }: { screenMounted: boolean }) {
      return (
        <CommandRegistryProvider>
          <Palette />
          {screenMounted ? <Screen /> : null}
        </CommandRegistryProvider>
      );
    }

    const { rerender } = render(<Tree screenMounted />);
    expect(screen.getByText("Replay delivery")).toBeInTheDocument();

    rerender(<Tree screenMounted={false} />);
    expect(screen.queryByText("Replay delivery")).not.toBeInTheDocument();
  });
});
