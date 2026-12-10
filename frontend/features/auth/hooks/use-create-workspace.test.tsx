import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useEndpoints } from "@/features/endpoints/hooks/use-endpoints";
import { createQueryClient } from "@/features/query/providers/query-provider";
import { resetAccessGrantForTests } from "@/lib/api/access-token";
import { resetActiveWorkspaceForTests } from "@/lib/api/active-workspace";
import { applySessionGrant, clearSession, resetRefreshStateForTests } from "@/lib/api/auth-refresh";
import { endpointFixtures } from "@/mocks/fixtures/endpoints";
import { SEEDED_USER, createUser, issueTokenPair } from "@/mocks/fixtures/users";
import { server } from "@/mocks/node";
import { SessionProvider } from "../providers/session-provider";
import { WorkspaceProvider, useCurrentWorkspace } from "../providers/workspace-provider";
import { useCreateWorkspace } from "./use-create-workspace";
import { ME_QUERY_KEY, type Me } from "./use-me";

function Data() {
  const { endpoints, isLoading } = useEndpoints();
  return (
    <output aria-label="Data">
      {isLoading ? "loading" : endpoints.map((e) => e.url).join(",") || "empty"}
    </output>
  );
}
function Harness({ onCreated }: { onCreated(): void }) {
  const { workspaceId, workspaces, setWorkspace } = useCurrentWorkspace();
  const mutation = useCreateWorkspace(onCreated);
  return (
    <>
      <output aria-label="Workspace">{workspaces.find((w) => w.id === workspaceId)?.name}</output>
      <button onClick={() => mutation.create("Fresh workspace")}>Create</button>
      <button onClick={() => setWorkspace(SEEDED_USER.workspaces[1]!.workspaceId)}>Switch</button>
      {workspaceId ? <Data /> : null}
    </>
  );
}
afterEach(() => {
  resetAccessGrantForTests();
  resetRefreshStateForTests();
  resetActiveWorkspaceForTests();
});
beforeEach(() => {
  const pair = issueTokenPair(SEEDED_USER.userId);
  applySessionGrant({ accessToken: pair.access_token, expiresIn: pair.expires_in });
});
it.each(["Create", "Switch"])(
  "%s discards a pending endpoint response from the previous workspace",
  async (action) => {
    const created = vi.fn();
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const requests: (string | null)[] = [];
    server.use(
      http.get("*/api/v1/endpoints", async ({ request }) => {
        const workspace = request.headers.get("X-Workspace-Id");
        requests.push(workspace);
        if (workspace === SEEDED_USER.workspaceId) {
          await hold;
          return HttpResponse.json([endpointFixtures[0]]);
        }
        return HttpResponse.json([]);
      }),
    );
    const client = createQueryClient();
    const view = render(
      <QueryClientProvider client={client}>
        <SessionProvider>
          <WorkspaceProvider>
            <Harness onCreated={created} />
          </WorkspaceProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    try {
      await waitFor(() => expect(requests).toEqual([SEEDED_USER.workspaceId]));
      await userEvent.setup().click(screen.getByRole("button", { name: action }));
      if (action === "Create") await waitFor(() => expect(created).toHaveBeenCalledOnce());
      await waitFor(() =>
        expect(screen.getByLabelText("Workspace")).toHaveTextContent(
          action === "Create" ? "Fresh workspace" : "Signal Room",
        ),
      );
      const selectedId = localStorage.getItem("hf.workspace");
      await waitFor(() => expect(requests).toEqual([SEEDED_USER.workspaceId, selectedId]));
      // The new workspace must finish without waiting for the old response.
      await waitFor(() => expect(screen.getByLabelText("Data")).toHaveTextContent("empty"));
      await act(async () => release());
      await waitFor(() => expect(screen.getByLabelText("Data")).not.toHaveTextContent("loading"));
      await waitFor(() => expect(client.isFetching()).toBe(0));
      expect(client.getQueryState(["endpoints", "list"])?.isInvalidated).toBe(false);
      expect(screen.getByLabelText("Data")).toHaveTextContent("empty");
    } finally {
      release();
      view.unmount();
      client.clear();
    }
  },
);

it.each(["another account", "a new session for the same account"])(
  "does not adopt a late workspace creation after signing in to %s",
  async (nextSession) => {
    const onCreated = vi.fn();
    let release!: () => void;
    let started!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const requested = new Promise<void>((resolve) => {
      started = resolve;
    });
    const lateWorkspaceId = "6f8c48d2-8a3c-4a67-91f2-3d9a5e6b7c80";
    server.use(
      http.post("*/api/v1/workspaces", async () => {
        started();
        await hold;
        return HttpResponse.json(
          {
            workspace_id: lateWorkspaceId,
            name: "Old session workspace",
            role: "owner",
            joined_at: new Date().toISOString(),
          },
          { status: 201 },
        );
      }),
    );

    const client = createQueryClient();
    const view = render(
      <QueryClientProvider client={client}>
        <SessionProvider>
          <WorkspaceProvider>
            <Harness onCreated={onCreated} />
          </WorkspaceProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    try {
      await waitFor(() =>
        expect(screen.getByLabelText("Workspace")).toHaveTextContent("Analytical Engine"),
      );
      await userEvent.setup().click(screen.getByRole("button", { name: "Create" }));
      await requested;
      // Retain the actual mutation: clearing QueryClient removes it from the
      // cache, but cannot cancel the response or its onSuccess callback.
      const pending = client
        .getMutationCache()
        .getAll()
        .find((mutation) => mutation.state.status === "pending");
      expect(pending).toBeDefined();

      const nextUser =
        nextSession === "another account"
          ? createUser("next@example.com", "test-password", "Next account workspace")
          : SEEDED_USER;
      const pair = issueTokenPair(nextUser.userId);
      act(() => {
        clearSession({ revokeAtBff: false });
        applySessionGrant({ accessToken: pair.access_token, expiresIn: pair.expires_in });
      });
      await waitFor(() =>
        expect(client.getQueryData<Me>(ME_QUERY_KEY)?.email).toBe(nextUser.email),
      );
      const expectedWorkspace = nextUser.workspaces[0]!;
      await waitFor(() =>
        expect(screen.getByLabelText("Workspace")).toHaveTextContent(expectedWorkspace.name),
      );

      await act(async () => release());
      await waitFor(() => expect(pending!.state.status).toBe("success"));

      expect(onCreated).not.toHaveBeenCalled();
      expect(
        client.getQueryData<Me>(ME_QUERY_KEY)?.workspaces.map((workspace) => workspace.id),
      ).not.toContain(lateWorkspaceId);
      expect(localStorage.getItem("hf.workspace")).not.toBe(lateWorkspaceId);
      expect(screen.getByLabelText("Workspace")).toHaveTextContent(expectedWorkspace.name);
    } finally {
      release();
      view.unmount();
      client.clear();
    }
  },
);
