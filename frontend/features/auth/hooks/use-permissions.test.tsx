import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetActiveWorkspaceForTests } from "@/lib/api/active-workspace";
import type { WorkspaceSummary } from "@/lib/domain/session";

import { Can } from "../components/can";
import { WorkspaceProvider } from "../providers/workspace-provider";

import { useCan, usePermissions } from "./use-permissions";

/**
 * The wiring, not the matrix: `capability.test.ts` already proves what each
 * role may do, table-driven. What these tests pin is the seam — that the hooks
 * read the *selected* workspace's role off the provider, and that `Can`
 * renders or withholds accordingly. The session is faked the same way the
 * provider's own tests fake it, because the list's provenance is `use-me`'s
 * test's business.
 */
const OWNED: WorkspaceSummary = { id: "ws_owned", name: "Analytical Engine", role: "owner" };
const VIEWED: WorkspaceSummary = { id: "ws_viewed", name: "Signal Room", role: "viewer" };

const session = vi.hoisted(() => ({ workspaces: [] as readonly WorkspaceSummary[] }));

vi.mock("../providers/session-provider", () => ({
  useSession: () => ({ workspaces: session.workspaces }),
}));

let client: QueryClient;

beforeEach(() => {
  session.workspaces = [OWNED, VIEWED];
  resetActiveWorkspaceForTests();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  client.clear();
});

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <WorkspaceProvider>{children}</WorkspaceProvider>
    </QueryClientProvider>
  );
}

describe("useCan / usePermissions", () => {
  it("answers from the selected workspace's role", () => {
    const { result } = renderHook(
      () => ({
        manage: useCan("members.manage"),
        read: useCan("apikeys.read"),
        all: usePermissions(),
      }),
      { wrapper: Wrapper },
    );

    // The first membership is selected by default, and it is owned.
    expect(result.current.manage).toBe(true);
    expect(result.current.read).toBe(true);
    expect(result.current.all.has("audit.read")).toBe(true);
  });

  it("denies everything while no workspace is selected", () => {
    session.workspaces = [];

    const { result } = renderHook(() => useCan("apikeys.read"), { wrapper: Wrapper });

    expect(result.current).toBe(false);
  });
});

describe("Can", () => {
  it("mounts children only when the capability is granted", () => {
    render(
      <Wrapper>
        <Can capability="members.manage">
          <button type="button">Invite member</button>
        </Can>
      </Wrapper>,
    );

    expect(screen.getByRole("button", { name: "Invite member" })).toBeInTheDocument();
  });

  it("renders the fallback — not the children — when denied", () => {
    session.workspaces = [VIEWED];

    render(
      <Wrapper>
        <Can capability="members.manage" fallback={<p>Admins only.</p>}>
          <button type="button">Invite member</button>
        </Can>
      </Wrapper>,
    );

    // Unmounted, not hidden: nothing gated may leak into the DOM.
    expect(screen.queryByRole("button", { name: "Invite member" })).not.toBeInTheDocument();
    expect(screen.getByText("Admins only.")).toBeInTheDocument();
  });

  it("renders nothing at all when denied without a fallback", () => {
    session.workspaces = [VIEWED];

    const { container } = render(
      <Wrapper>
        <Can capability="audit.read">
          <p>The audit table</p>
        </Can>
      </Wrapper>,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
