import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Harness, authenticateForTests } from "@/tests/harness";

import { AlertsScreen } from "./alerts-screen";

/**
 * The screen against the real MSW backend: the create flow end to end, the
 * row toggle, and the tab into the ledger. The router is mocked because the
 * assertions are about what the screen renders, not where jsdom navigates;
 * everything below it — hooks, cache, handlers — is the production stack.
 */

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
let params = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/alerts",
  useSearchParams: () => params,
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

beforeEach(() => {
  authenticateForTests();
  params = new URLSearchParams();
  replace.mockClear();
});

async function renderScreen() {
  const view = render(<AlertsScreen />, { wrapper: Harness });
  // The seeded workspace-wide rule — once it is on screen, the list is loaded.
  await screen.findByText("oncall@example.com");
  return view;
}

describe("AlertsScreen", () => {
  it("creates a rule end to end against the mock backend", async () => {
    const user = userEvent.setup();
    await renderScreen();

    await user.click(screen.getByRole("button", { name: "New rule" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Destination/), "alerts@example.com");
    await user.type(screen.getByLabelText(/Failure threshold/), "7");
    await user.type(screen.getByLabelText(/Window minutes/), "15");
    await user.click(screen.getByRole("button", { name: "Create rule" }));

    // Confirmed by the server and swapped into the list — the dialog closes on
    // the 201, so its absence is the success signal.
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText("alerts@example.com")).toBeInTheDocument();
    expect(screen.getByText("7 fails / 15 min")).toBeInTheDocument();
  });

  it("opens the create dialog from ?panel=new, for the palette and shared links", async () => {
    params = new URLSearchParams("panel=new");
    render(<AlertsScreen />, { wrapper: Harness });

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("New alert rule")).toBeInTheDocument();
  });

  it("pauses a rule from its row", async () => {
    const user = userEvent.setup();
    await renderScreen();

    // The seeded ops rule is active; the workspace-wide one is already paused.
    expect(screen.getByText("Active")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Pause/ }));

    // Optimistic first, then confirmed by the real PATCH handler.
    await waitFor(() => expect(screen.queryByText("Active")).not.toBeInTheDocument());
    expect(screen.getAllByText("Paused")).toHaveLength(2);
  });

  it("deletes a rule behind an explicit confirm", async () => {
    const user = userEvent.setup();
    await renderScreen();

    await user.click(screen.getAllByRole("button", { name: /Delete/ })[0]!);
    await user.click(screen.getByRole("button", { name: "Delete rule" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByText("ops@example.com")).not.toBeInTheDocument());
    expect(screen.getByText("Alert rule deleted")).toBeInTheDocument();
  });

  it("shows the ledger on the notifications tab", async () => {
    const user = userEvent.setup();
    await renderScreen();

    await user.click(screen.getByRole("tab", { name: "Notifications" }));

    // 55 seeded rows against a 50-row page: rows render, and the full first
    // page keeps the load-more affordance on screen.
    await waitFor(() => expect(screen.getAllByText("Sent").length).toBeGreaterThan(0));
    expect(screen.getByRole("button", { name: "Load more" })).toBeInTheDocument();
    // Rule labels resolve through the rules list, not through ids.
    expect(screen.getAllByText("ops@example.com").length).toBeGreaterThan(0);
  });
});
