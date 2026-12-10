import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getActiveWorkspace, resetActiveWorkspaceForTests } from "@/lib/api/active-workspace";
import type { WorkspaceSummary } from "@/lib/domain/session";

import { WorkspaceProvider, useCurrentWorkspace } from "./workspace-provider";

/**
 * Selection, and the three things it has to actually do: pick, persist, and
 * re-scope the adapter.
 *
 * The membership *list* is not this provider's — it arrives on the session
 * context with the rest of `/me` — so `useSession` is faked here and the list is
 * an input. `use-me.test.tsx` covers where it really comes from.
 */
const ACME: WorkspaceSummary = { id: "ws_acme", name: "Analytical Engine", role: "owner" };
const SIGNAL: WorkspaceSummary = { id: "ws_signal", name: "Signal Room", role: "member" };

const session = vi.hoisted(() => ({ workspaces: [] as readonly WorkspaceSummary[] }));

vi.mock("./session-provider", () => ({
  useSession: () => ({ workspaces: session.workspaces }),
}));

const STORAGE_KEY = "hf.workspace";

let client: QueryClient;

beforeEach(() => {
  session.workspaces = [ACME, SIGNAL];
  resetActiveWorkspaceForTests();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  client.clear();
});

function mountWorkspace() {
  return renderHook(() => useCurrentWorkspace(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <WorkspaceProvider>{children}</WorkspaceProvider>
      </QueryClientProvider>
    ),
  });
}

describe("WorkspaceProvider — what is selected", () => {
  it("offers every membership the session reported", () => {
    const { result } = mountWorkspace();

    expect(result.current.workspaces).toEqual([ACME, SIGNAL]);
  });

  it("starts on the oldest membership when nothing has been chosen", () => {
    // `/me` sorts by `joined_at`, so the first entry is the account's original
    // workspace — the one the backend would have resolved by itself.
    const { result } = mountWorkspace();

    expect(result.current.workspaceId).toBe(ACME.id);
  });

  it("has nothing selected while the identity query has not answered", () => {
    session.workspaces = [];

    const { result } = mountWorkspace();

    // Not a failure state and not an empty account either — the switcher's own
    // copy is written to cover both, because this provider cannot tell them apart.
    expect(result.current.workspaceId).toBeNull();
    expect(result.current.workspaces).toHaveLength(0);
  });

  it("restores a choice made in a previous document", () => {
    localStorage.setItem(STORAGE_KEY, SIGNAL.id);

    const { result } = mountWorkspace();

    expect(result.current.workspaceId).toBe(SIGNAL.id);
  });

  it("ignores a stored workspace the user no longer belongs to", () => {
    // Membership can be revoked between two visits, and `localStorage` is
    // user-editable besides. Honouring the stored id would scope every request to
    // a workspace the API answers 403 for, with no way back but clearing storage.
    localStorage.setItem(STORAGE_KEY, "ws_revoked");

    const { result } = mountWorkspace();

    expect(result.current.workspaceId).toBe(ACME.id);
  });

  it("keeps the workspace list identical across renders", () => {
    const { result, rerender } = mountWorkspace();
    const first = result.current.workspaces;

    rerender();

    expect(result.current.workspaces).toBe(first);
  });
});

describe("WorkspaceProvider — who you are here", () => {
  it("reports the selected membership's role and its capability set", () => {
    const { result } = mountWorkspace();

    expect(result.current.role).toBe("owner");
    expect(result.current.capabilities.has("members.manage")).toBe(true);
  });

  /**
   * The live re-gate: switching to a workspace where the same person is only a
   * member must swap the whole capability set in the same commit — this is the
   * mechanism behind "an admin-only action disappears without a reload".
   */
  it("re-derives capabilities when the selection moves", async () => {
    const { result } = mountWorkspace();

    act(() => result.current.setWorkspace(SIGNAL.id));

    await waitFor(() => expect(result.current.role).toBe("member"));
    expect(result.current.capabilities.has("members.manage")).toBe(false);
    expect(result.current.capabilities.has("apikeys.read")).toBe(true);
  });

  it("grants nothing while there is no selection", () => {
    session.workspaces = [];

    const { result } = mountWorkspace();

    expect(result.current.role).toBeNull();
    expect(result.current.capabilities.size).toBe(0);
  });

  it("hands out stable capability identities across renders", () => {
    const { result, rerender } = mountWorkspace();
    const first = result.current.capabilities;

    rerender();

    expect(result.current.capabilities).toBe(first);
  });
});

describe("WorkspaceProvider — selecting one", () => {
  it("moves the selection and remembers it for the next document", async () => {
    const { result } = mountWorkspace();

    act(() => result.current.setWorkspace(SIGNAL.id));

    await waitFor(() => expect(result.current.workspaceId).toBe(SIGNAL.id));
    expect(localStorage.getItem(STORAGE_KEY)).toBe(SIGNAL.id);
  });

  /**
   * The half that makes the control real rather than decorative: the adapter
   * sends `X-Workspace-Id` from a module store, and a selection that never
   * reached it would move a label in a dropdown and change no request.
   */
  it("re-scopes the API adapter", () => {
    const { result } = mountWorkspace();

    // Seeded by the mount effect, so the first request of a document is already
    // scoped rather than waiting for a switch that may never come.
    expect(getActiveWorkspace()).toBe(ACME.id);

    act(() => result.current.setWorkspace(SIGNAL.id));

    expect(getActiveWorkspace()).toBe(SIGNAL.id);
  });

  it("cancels old requests before removing their cache and remounting new scope", async () => {
    const { result } = mountWorkspace();
    client.setQueryData(["endpoints"], "acme endpoint");
    let finish!: () => void;
    const cancel = vi.spyOn(client, "cancelQueries").mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );

    act(() => result.current.setWorkspace(SIGNAL.id));
    expect(getActiveWorkspace()).toBe(SIGNAL.id);
    expect(cancel).toHaveBeenCalledOnce();
    // The old consumer is unmounted, so its last published value remains A
    // until the old requests and cached rows have both been removed.
    expect(result.current.workspaceId).toBe(ACME.id);
    expect(client.getQueryData(["endpoints"])).toBe("acme endpoint");
    await act(async () => finish());
    expect(result.current.workspaceId).toBe(SIGNAL.id);
    expect(client.getQueryData(["endpoints"])).toBeUndefined();
  });

  it("removes every workspace query family and preserves only session identity", async () => {
    const { result } = mountWorkspace();
    const keys = [
      ["endpoints"],
      ["deliveries"],
      ["analytics"],
      ["alert-rules"],
      ["members"],
      ["api-keys"],
      ["invitations"],
      ["audit"],
    ];
    for (const key of keys) client.setQueryData(key, "scoped to acme");
    client.setQueryData(["session", "me"], "identity");

    act(() => result.current.setWorkspace(SIGNAL.id));
    await waitFor(() => expect(result.current.workspaceId).toBe(SIGNAL.id));
    for (const key of keys) expect(client.getQueryData(key)).toBeUndefined();
    expect(client.getQueryData(["session", "me"])).toBe("identity");
  });

  it("applies the same isolation boundary to workspace selection from another tab", async () => {
    const { result } = mountWorkspace();
    client.setQueryData(["endpoints"], "acme endpoint");
    act(() => {
      localStorage.setItem(STORAGE_KEY, SIGNAL.id);
      window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY, newValue: SIGNAL.id }));
    });
    await waitFor(() => expect(result.current.workspaceId).toBe(SIGNAL.id));
    expect(getActiveWorkspace()).toBe(SIGNAL.id);
    expect(client.getQueryData(["endpoints"])).toBeUndefined();
    expect(result.current.role).toBe("member");
  });

  it("clears the retained client cache when selection changes while the provider is unmounted", async () => {
    const first = mountWorkspace();
    client.setQueryData(["endpoints"], "acme endpoint");
    first.unmount();

    // The query client outlives route-group providers. A tab visiting a public
    // route can miss a storage event before it returns to the console.
    localStorage.setItem(STORAGE_KEY, SIGNAL.id);
    const rendered: { workspaceId: string | null; cached: unknown }[] = [];
    const second = renderHook(
      () => {
        const workspace = useCurrentWorkspace();
        rendered.push({
          workspaceId: workspace.workspaceId,
          cached: client.getQueryData(["endpoints"]),
        });
        return workspace;
      },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>
            <WorkspaceProvider>{children}</WorkspaceProvider>
          </QueryClientProvider>
        ),
      },
    );

    await waitFor(() => expect(second.result.current?.workspaceId).toBe(SIGNAL.id));
    expect(getActiveWorkspace()).toBe(SIGNAL.id);
    expect(client.getQueryData(["endpoints"])).toBeUndefined();
    expect(rendered).not.toContainEqual({ workspaceId: SIGNAL.id, cached: "acme endpoint" });
  });

  it.each(["old-first", "new-first"])(
    "keeps the latest rapid selection when overlapping cancellations finish %s",
    async (completionOrder) => {
      const latest: WorkspaceSummary = {
        id: "ws_latest",
        name: "Latest workspace",
        role: "viewer",
      };
      session.workspaces = [ACME, SIGNAL, latest];
      const { result } = mountWorkspace();
      client.setQueryData(["endpoints"], "acme endpoint");
      const finish: (() => void)[] = [];
      const cancel = vi.spyOn(client, "cancelQueries").mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            finish.push(resolve);
          }),
      );

      act(() => result.current.setWorkspace(SIGNAL.id));
      act(() => result.current.setWorkspace(latest.id));
      expect(cancel).toHaveBeenCalledTimes(2);
      expect(getActiveWorkspace()).toBe(latest.id);

      if (completionOrder === "old-first") {
        await act(async () => finish[0]!());
        expect(result.current.workspaceId).toBe(ACME.id);
        expect(client.getQueryData(["endpoints"])).toBe("acme endpoint");
      }

      await act(async () => finish[1]!());
      expect(result.current.workspaceId).toBe(latest.id);
      expect(result.current.role).toBe("viewer");
      expect(client.getQueryData(["endpoints"])).toBeUndefined();
      client.setQueryData(["endpoints"], "latest endpoint");

      if (completionOrder === "new-first") {
        await act(async () => finish[0]!());
      }
      expect(result.current.workspaceId).toBe(latest.id);
      expect(getActiveWorkspace()).toBe(latest.id);
      expect(client.getQueryData(["endpoints"])).toBe("latest endpoint");
    },
  );
});

describe("useCurrentWorkspace", () => {
  it("throws a named error when used outside the provider", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    function Orphan() {
      useCurrentWorkspace();
      return null;
    }

    expect(() => render(<Orphan />)).toThrow(
      /useCurrentWorkspace must be used inside <WorkspaceProvider>/,
    );

    consoleError.mockRestore();
  });
});
