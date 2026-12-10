import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useCommandRegistry } from "@/features/command/hooks/use-command-registry";
import { CommandRegistryProvider } from "@/features/command/providers/command-registry-provider";
import { roleToCapabilities, type Capability, type WorkspaceRole } from "@/lib/domain/capability";
import { DELIVERY_IDS } from "@/mocks/fixtures/deliveries";
import { Harness, authenticateForTests } from "@/tests/harness";

import { DeliveryDetailScreen } from "./delivery-detail-screen";

const permission = vi.hoisted(() => ({ role: "owner" as WorkspaceRole }));
vi.mock("@/features/auth/hooks/use-permissions", () => ({
  useCan: (capability: Capability) => roleToCapabilities(permission.role).has(capability),
}));

beforeEach(() => {
  permission.role = "owner";
});

/**
 * The detail screen's one action, in both of its doorways: the header button
 * and the ⌘K registration. The probe stands in for the palette — what matters
 * is that the screen registered a runnable, correctly-disabled command, not how
 * the palette renders it.
 */

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: vi.fn(),
    push: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => "/deliveries/some-id",
}));

beforeEach(authenticateForTests);

/** Reads the registry the way `CommandPaletteHost` would, minus the palette. */
function CommandProbe() {
  const { commands } = useCommandRegistry();
  const command = commands.find((entry) => entry.id === "delivery:replay");
  if (!command) return null;

  return (
    <button type="button" disabled={command.disabled} onClick={() => command.run()}>
      run replay command
    </button>
  );
}

function renderScreen(id: string) {
  return render(
    <Harness>
      <CommandRegistryProvider>
        <CommandProbe />
        <DeliveryDetailScreen id={id} />
      </CommandRegistryProvider>
    </Harness>,
  );
}

describe("DeliveryDetailScreen replay", () => {
  it("hides replay controls and disables the palette command for a viewer", async () => {
    permission.role = "viewer";
    renderScreen(DELIVERY_IDS.deadLettered);
    await screen.findByRole("button", { name: "Refresh" });
    expect(screen.queryByRole("button", { name: "Replay" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "run replay command" })).toBeDisabled();
  });

  it("offers Replay in the header for a dead-lettered delivery", async () => {
    renderScreen(DELIVERY_IDS.deadLettered);

    expect(await screen.findByRole("button", { name: "Replay" })).toBeInTheDocument();
  });

  /** Absence, not a disabled button — the state diagram explains why. */
  it("offers no Replay for a delivery that landed", async () => {
    renderScreen(DELIVERY_IDS.landed);

    // The header has settled once Refresh is up.
    await screen.findByRole("button", { name: "Refresh" });
    expect(screen.queryByRole("button", { name: "Replay" })).not.toBeInTheDocument();
  });

  it("replays through the confirm dialog and reports the queued clone", async () => {
    const user = userEvent.setup();
    renderScreen(DELIVERY_IDS.deadLettered);

    await user.click(await screen.findByRole("button", { name: "Replay" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Replay this delivery?" });
    await user.click(within(dialog).getByRole("button", { name: "Replay" }));

    await waitFor(() => expect(screen.getByText("Replay queued")).toBeInTheDocument());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("registers a ⌘K command that opens the same confirm dialog", async () => {
    const user = userEvent.setup();
    renderScreen(DELIVERY_IDS.deadLettered);

    await screen.findByRole("button", { name: "Replay" });

    const probe = screen.getByRole("button", { name: "run replay command" });
    expect(probe).toBeEnabled();

    await user.click(probe);

    expect(
      await screen.findByRole("alertdialog", { name: "Replay this delivery?" }),
    ).toBeInTheDocument();
  });

  it("registers the command disabled when the delivery is not replayable", async () => {
    renderScreen(DELIVERY_IDS.landed);

    await screen.findByRole("button", { name: "Refresh" });

    // Disabled rather than absent: a palette row that vanishes teaches the user
    // the palette cannot be trusted to hold everything.
    expect(screen.getByRole("button", { name: "run replay command" })).toBeDisabled();
  });
});
