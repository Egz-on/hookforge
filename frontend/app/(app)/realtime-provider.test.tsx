import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RealtimeProvider } from "./realtime-provider";

/**
 * The gate is three lines of composition, and the composition is what these
 * tests pin: the feed provider is ALWAYS in the tree, and only its workspace
 * prop tracks the session. The structural version of this gate — children bare
 * until identity resolves, then wrapped — remounted the entire subtree the
 * moment `/me` settled, which on a slow boot is after the user has a dialog
 * open. The auth contexts and the slice provider are stubbed — mounting the
 * real ones would make this a test of the session layer, which owns its own.
 */

const auth = vi.hoisted(() => ({
  status: "authenticated",
  workspaceId: "b3d47e18-0a52-4f96-8c7d-1e5b9a2c6403" as string | null,
}));

vi.mock("@/features/auth/providers/session-provider", () => ({
  useSession: () => ({ status: auth.status }),
}));

vi.mock("@/features/auth/providers/workspace-provider", () => ({
  useCurrentWorkspace: () => ({ workspaceId: auth.workspaceId }),
}));

vi.mock("@/features/realtime/providers/realtime-provider", () => ({
  RealtimeFeedProvider: ({
    workspaceId,
    children,
  }: {
    workspaceId: string | null;
    children: React.ReactNode;
  }) => (
    <div data-testid="feed-provider" data-workspace={workspaceId ?? "none"}>
      {children}
    </div>
  ),
}));

beforeEach(() => {
  auth.status = "authenticated";
  auth.workspaceId = "b3d47e18-0a52-4f96-8c7d-1e5b9a2c6403";
});

describe("RealtimeProvider (gate)", () => {
  it("scopes the feed provider to the selected workspace when signed in", () => {
    render(
      <RealtimeProvider>
        <p>console</p>
      </RealtimeProvider>,
    );

    const provider = screen.getByTestId("feed-provider");
    expect(provider).toHaveAttribute("data-workspace", auth.workspaceId);
    expect(provider).toHaveTextContent("console");
  });

  it("keeps the provider mounted but unscoped while the session resolves", () => {
    auth.status = "loading";

    render(
      <RealtimeProvider>
        <p>console</p>
      </RealtimeProvider>,
    );

    expect(screen.getByTestId("feed-provider")).toHaveAttribute("data-workspace", "none");
    expect(screen.getByText("console")).toBeInTheDocument();
  });

  it("scopes no feed for a member of no workspace", () => {
    auth.workspaceId = null;

    render(
      <RealtimeProvider>
        <p>console</p>
      </RealtimeProvider>,
    );

    expect(screen.getByTestId("feed-provider")).toHaveAttribute("data-workspace", "none");
    expect(screen.getByText("console")).toBeInTheDocument();
  });

  it("scopes no feed for an anonymous visitor even with a stale workspace choice", () => {
    // The persisted workspace preference can outlive the session; the gate
    // must key on the SESSION, not on localStorage's memory of one.
    auth.status = "anonymous";

    render(
      <RealtimeProvider>
        <p>console</p>
      </RealtimeProvider>,
    );

    expect(screen.getByTestId("feed-provider")).toHaveAttribute("data-workspace", "none");
  });

  /**
   * The regression this file exists for: identity settling late must CHANGE A
   * PROP, not the tree. A remount here is what tore down an open dialog when
   * `/me` answered slowly — the child must survive the transition.
   */
  it("does not remount the subtree when identity settles after first paint", () => {
    auth.status = "loading";
    auth.workspaceId = null;

    const { rerender } = render(
      <RealtimeProvider>
        <input aria-label="Draft" defaultValue="typed before identity settled" />
      </RealtimeProvider>,
    );

    const draft = screen.getByLabelText<HTMLInputElement>("Draft");
    draft.value = "edited";

    auth.status = "authenticated";
    auth.workspaceId = "b3d47e18-0a52-4f96-8c7d-1e5b9a2c6403";
    rerender(
      <RealtimeProvider>
        <input aria-label="Draft" defaultValue="typed before identity settled" />
      </RealtimeProvider>,
    );

    // Same DOM node, same user state: the settle was a prop change, not a
    // teardown. A remounted input would have been reset to its defaultValue.
    expect(screen.getByLabelText<HTMLInputElement>("Draft")).toBe(draft);
    expect(draft.value).toBe("edited");
    expect(screen.getByTestId("feed-provider")).toHaveAttribute("data-workspace", auth.workspaceId);
  });
});
