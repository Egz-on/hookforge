import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { roleToCapabilities, type Capability, type WorkspaceRole } from "@/lib/domain/capability";
import { DELIVERY_IDS } from "@/mocks/fixtures/deliveries";
import { Harness, authenticateForTests } from "@/tests/harness";

import { DeliveriesScreen } from "./deliveries-screen";

const permission = vi.hoisted(() => ({ role: "owner" as WorkspaceRole }));
vi.mock("@/features/auth/hooks/use-permissions", () => ({
  useCan: (capability: Capability) => roleToCapabilities(permission.role).has(capability),
}));

beforeEach(() => {
  permission.role = "owner";
});

/**
 * The replay flows end to end against the real mock handlers: the confirm
 * dialog is the only thing between a click and a clone, and the clone's
 * arrival — a new `pending` row after the invalidation refetch — is the
 * observable that proves the cache wiring, not just the request.
 */

const state = vi.hoisted(() => ({
  search: "",
  replace: vi.fn(),
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: state.replace,
    push: state.push,
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => "/deliveries",
  useSearchParams: () => new URLSearchParams(state.search),
}));

beforeEach(() => {
  authenticateForTests();
  state.search = "";
  state.replace.mockClear();
});

function renderScreen() {
  return render(
    <Harness>
      <DeliveriesScreen />
    </Harness>,
  );
}

/** The fixture board holds four rows; the header row is not one of them. */
function dataRows(): HTMLElement[] {
  return screen.getAllByRole("row").slice(1);
}

async function boardLoaded() {
  // The dead-lettered fixture's short id — the row every replay case turns on.
  await screen.findByText("a41f7d06");
}

describe("DeliveriesScreen replay", () => {
  it("keeps delivery history visible but hides replay and selection from a viewer", async () => {
    permission.role = "viewer";
    renderScreen();
    await boardLoaded();
    expect(dataRows()).toHaveLength(4);
    expect(screen.queryByRole("button", { name: "Replay" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("offers the row action and the checkbox only on the dead-lettered row", async () => {
    renderScreen();
    await boardLoaded();

    expect(dataRows()).toHaveLength(4);
    expect(screen.getAllByRole("button", { name: "Replay" })).toHaveLength(1);
    const checkbox = screen.getByRole("checkbox");
    expect(checkbox).toHaveAccessibleName("Select delivery a41f7d06");
  });

  it("replays a single delivery through the confirm dialog and shows the clone arrive", async () => {
    const user = userEvent.setup();
    renderScreen();
    await boardLoaded();

    await user.click(screen.getByRole("button", { name: "Replay" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Replay this delivery?" });
    expect(dialog).toHaveAccessibleDescription(/Replaying twice delivers twice/);

    await user.click(within(dialog).getByRole("button", { name: "Replay" }));

    await waitFor(() => expect(screen.getByText("Replay queued")).toBeInTheDocument());
    // The invalidation refetch is what surfaces the clone — a fifth, pending row.
    await waitFor(() => expect(dataRows()).toHaveLength(5));
  });

  it("cancelling the confirm dialog replays nothing", async () => {
    const user = userEvent.setup();
    renderScreen();
    await boardLoaded();

    await user.click(screen.getByRole("button", { name: "Replay" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(dataRows()).toHaveLength(4);
  });

  it("runs a bulk replay from the selection bar and clears the selection after", async () => {
    const user = userEvent.setup();
    renderScreen();
    await boardLoaded();

    await user.click(screen.getByRole("checkbox", { name: "Select delivery a41f7d06" }));

    expect(screen.getByText(/delivery selected/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Replay 1 delivery" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Replay 1 delivery?" });
    await user.click(within(dialog).getByRole("button", { name: "Replay all" }));

    // The bar's summary survives the run; the selection does not — the row that
    // replayed is still dead-lettered, and leaving it armed invites a second
    // batch of duplicates. The status is queried by name because Radix toasts
    // announce from their own `role="status"` region.
    await waitFor(() =>
      expect(screen.getByRole("status", { name: "Selection status" })).toHaveTextContent(
        "Replayed 1 of 1",
      ),
    );
    await waitFor(() => expect(dataRows()).toHaveLength(5));
    expect(screen.getByRole("checkbox", { name: "Select delivery a41f7d06" })).not.toBeChecked();

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("status", { name: "Selection status" })).not.toBeInTheDocument();
  });

  it("keeps the untouched original in the board — a replay clones, it does not move", async () => {
    const user = userEvent.setup();
    renderScreen();
    await boardLoaded();

    await user.click(screen.getByRole("button", { name: "Replay" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Replay" }));

    await waitFor(() => expect(dataRows()).toHaveLength(5));
    // The original's short id is still on the board: the engine cloned its
    // message, it did not consume the row.
    expect(screen.getByText(String(DELIVERY_IDS.deadLettered).split("-")[0]!)).toBeInTheDocument();
  });
});
