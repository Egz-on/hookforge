import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations } from "@/tests/a11y";

import { useRegisterCommands, type CommandRegistration } from "../hooks/use-command-registry";
import { CommandRegistryProvider } from "../providers/command-registry-provider";

import { CommandPaletteHost } from "./command-palette-host";

/**
 * jsdom reports an empty `navigator.platform`, so the host falls back to a user
 * agent that says `darwin` and takes the Ctrl-K branch. Both branches are worth
 * asserting, so both are stubbed rather than one being inherited from whichever
 * machine runs the suite.
 */
function withPlatform(platform: string): () => void {
  const original = Object.getOwnPropertyDescriptor(window.navigator, "platform");
  Object.defineProperty(window.navigator, "platform", { value: platform, configurable: true });

  return () => {
    if (original) Object.defineProperty(window.navigator, "platform", original);
    else Reflect.deleteProperty(window.navigator, "platform");
  };
}

function Registrar({ commands }: { commands: CommandRegistration[] }) {
  useRegisterCommands(commands);
  return null;
}

function Harness({ commands }: { commands: CommandRegistration[] }) {
  return (
    <CommandRegistryProvider>
      <Registrar commands={commands} />
      <button type="button">Endpoints</button>
      <label>
        Endpoint URL
        <input type="text" />
      </label>
      <CommandPaletteHost />
    </CommandRegistryProvider>
  );
}

function commands(run = () => {}): CommandRegistration[] {
  return [
    { id: "nav.endpoints", label: "Go to Endpoints", group: "Navigate", hint: "g e", run },
    { id: "delivery.replay", label: "Replay delivery", group: "Deliveries", disabled: true, run },
  ];
}

/**
 * Dispatched rather than typed, because two of the assertions are about the
 * event itself: whether the default was prevented, and which element it started
 * from. `userEvent.keyboard` only ever aims at `document.activeElement`.
 */
function pressK(
  target: EventTarget,
  modifiers: { metaKey?: boolean; ctrlKey?: boolean },
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: "k",
    bubbles: true,
    cancelable: true,
    ...modifiers,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

describe("CommandPaletteHost", () => {
  it("opens on Ctrl-K away from Apple keyboards, and closes on Escape", async () => {
    const restore = withPlatform("Win32");
    render(<Harness commands={commands()} />);

    pressK(window, { ctrlKey: true });
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    restore();
  });

  it("opens on ⌘K on an Apple platform and leaves Ctrl-K to the OS", () => {
    const restore = withPlatform("MacIntel");
    render(<Harness commands={commands()} />);

    // Ctrl-K is macOS's kill-to-end-of-line in every text field; taking it would
    // break a binding the OS taught the user first.
    const ignored = pressK(window, { ctrlKey: true });
    expect(ignored.defaultPrevented).toBe(false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    pressK(window, { metaKey: true });
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    restore();
  });

  it("preventDefaults, so the browser's own Ctrl-K does not fire alongside it", () => {
    const restore = withPlatform("Win32");
    render(<Harness commands={commands()} />);

    const event = pressK(window, { ctrlKey: true });

    expect(event.defaultPrevented).toBe(true);
    restore();
  });

  it("stays out of the way while the user is typing", () => {
    const restore = withPlatform("Win32");
    render(<Harness commands={commands()} />);

    const field = screen.getByLabelText("Endpoint URL");
    const event = pressK(field, { ctrlKey: true });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // Not prevented either: a keystroke we chose to ignore is still the
    // browser's, and the field's, to handle.
    expect(event.defaultPrevented).toBe(false);

    restore();
  });

  it("stays out of the way inside a rich-text surface", () => {
    const restore = withPlatform("Win32");
    render(<Harness commands={commands()} />);

    const editable = document.createElement("div");
    // jsdom implements no editing host, so `isContentEditable` is absent
    // entirely; the attribute alone would not exercise the branch.
    Object.defineProperty(editable, "isContentEditable", { value: true });
    document.body.append(editable);

    expect(pressK(editable, { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    editable.remove();
    restore();
  });

  it("stops listening once it unmounts", () => {
    const restore = withPlatform("Win32");
    const { unmount } = render(<Harness commands={commands()} />);
    unmount();

    // A listener left on `window` would keep a detached React tree alive and
    // start setting state on it — the leak this cleanup exists to prevent.
    expect(pressK(window, { ctrlKey: true }).defaultPrevented).toBe(false);

    restore();
  });

  it("runs the registration behind the command the user picked, and closes", async () => {
    const restore = withPlatform("Win32");
    const run = vi.fn();
    render(<Harness commands={commands(run)} />);

    pressK(window, { ctrlKey: true });
    await userEvent.click(screen.getByRole("option", { name: /Go to Endpoints/ }));

    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    restore();
  });

  it("will not run a disabled command", async () => {
    const restore = withPlatform("Win32");
    const run = vi.fn();
    render(<Harness commands={commands(run)} />);

    pressK(window, { ctrlKey: true });
    await userEvent.click(screen.getByRole("option", { name: /Replay delivery/ }));

    expect(run).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    restore();
  });

  it("returns focus to whatever had it when the palette opened", async () => {
    const restore = withPlatform("Win32");
    render(<Harness commands={commands()} />);

    // No `DialogTrigger` anywhere: ⌘K opens the palette from wherever the user
    // was, and that is what focus has to come back to.
    const origin = screen.getByRole("button", { name: "Endpoints" });
    origin.focus();

    pressK(origin, { ctrlKey: true });
    expect(screen.getByRole("combobox")).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    expect(origin).toHaveFocus();

    restore();
  });

  it("has no axe violations with the palette open", async () => {
    const restore = withPlatform("Win32");
    const { baseElement } = render(<Harness commands={commands()} />);

    pressK(window, { ctrlKey: true });
    await expectNoAxeViolations(baseElement);

    restore();
  });
});
