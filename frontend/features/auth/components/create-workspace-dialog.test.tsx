import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createQueryClient } from "@/features/query/providers/query-provider";
import { resetAccessGrantForTests } from "@/lib/api/access-token";
import { resetActiveWorkspaceForTests } from "@/lib/api/active-workspace";
import { applySessionGrant, resetRefreshStateForTests } from "@/lib/api/auth-refresh";
import { SEEDED_USER, issueTokenPair } from "@/mocks/fixtures/users";
import { server } from "@/mocks/node";

import { SessionProvider } from "../providers/session-provider";
import { WorkspaceProvider, useCurrentWorkspace } from "../providers/workspace-provider";

import { CreateWorkspaceDialog } from "./create-workspace-dialog";

function Harness({ onCreated }: { onCreated(): void }) {
  const [open, setOpen] = useState(false);
  const { workspaceId, workspaces, role } = useCurrentWorkspace();
  const current = workspaces.find((workspace) => workspace.id === workspaceId);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open workspace creation
      </button>
      <output aria-label="Selected workspace">{current?.name}</output>
      <output aria-label="Current role">{role}</output>
      <output aria-label="Workspace count">{workspaces.length}</output>
      <CreateWorkspaceDialog open={open} onOpenChange={setOpen} onCreated={onCreated} />
    </>
  );
}

function mount(onCreated = vi.fn()) {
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
  return { ...view, client, onCreated };
}

beforeEach(() => {
  const pair = issueTokenPair(SEEDED_USER.userId);
  applySessionGrant({ accessToken: pair.access_token, expiresIn: pair.expires_in });
});

afterEach(() => {
  resetAccessGrantForTests();
  resetRefreshStateForTests();
  resetActiveWorkspaceForTests();
});

async function ready() {
  await waitFor(() =>
    expect(screen.getByLabelText("Selected workspace")).toHaveTextContent("Analytical Engine"),
  );
  await userEvent.setup().click(screen.getByRole("button", { name: "Open workspace creation" }));
}

describe("Add workspace", () => {
  it("rejects a blank name and focuses the field without calling the API", async () => {
    const request = vi.fn(() => HttpResponse.error());
    server.use(http.post("*/api/v1/workspaces", request));
    mount();
    await ready();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Workspace name/), "   ");
    await user.click(screen.getByRole("button", { name: "Create workspace" }));

    expect(screen.getByText("Enter a workspace name between 1 and 255 characters.")).toBeVisible();
    expect(screen.getByLabelText(/Workspace name/)).toHaveFocus();
    expect(request).not.toHaveBeenCalled();
  });

  it("creates the workspace, selects it as owner and remembers it after a remount", async () => {
    const view = mount();
    await ready();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Workspace name/), "  Production  ");
    await user.click(screen.getByRole("button", { name: "Create workspace" }));

    await waitFor(() => expect(view.onCreated).toHaveBeenCalledOnce());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Selected workspace")).toHaveTextContent("Production");
    expect(screen.getByLabelText("Current role")).toHaveTextContent("owner");
    expect(screen.getByLabelText("Workspace count")).toHaveTextContent("3");
    const selection = localStorage.getItem("hf.workspace");
    expect(selection).toBeTruthy();

    view.unmount();
    view.client.clear();
    mount();
    await waitFor(() =>
      expect(screen.getByLabelText("Selected workspace")).toHaveTextContent("Production"),
    );
    expect(localStorage.getItem("hf.workspace")).toBe(selection);
  });

  it("keeps the draft and current workspace when creation fails", async () => {
    server.use(
      http.post("*/api/v1/workspaces", () =>
        HttpResponse.json(
          { detail: "The workspace could not be saved.", code: "server_error" },
          { status: 500 },
        ),
      ),
    );
    const view = mount();
    await ready();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Workspace name/), "Staging");
    await user.click(screen.getByRole("button", { name: "Create workspace" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The service is having trouble. Try again in a moment.",
    );
    expect(screen.getByLabelText(/Workspace name/)).toHaveValue("Staging");
    expect(screen.getByLabelText("Selected workspace")).toHaveTextContent("Analytical Engine");
    expect(view.onCreated).not.toHaveBeenCalled();
  });

  it("prevents duplicate submissions and closing while a save is pending", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const request = vi.fn(async () => {
      await pending;
      return HttpResponse.json({ detail: "Try again.", code: "server_error" }, { status: 500 });
    });
    server.use(http.post("*/api/v1/workspaces", request));
    mount();
    await ready();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Workspace name/), "Pending workspace");
    await user.dblClick(screen.getByRole("button", { name: "Create workspace" }));
    await user.keyboard("{Escape}");

    expect(screen.getByRole("dialog", { name: "Add workspace" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(request).toHaveBeenCalledOnce();

    await act(async () => finish());
    await screen.findByRole("alert");
  });
});
