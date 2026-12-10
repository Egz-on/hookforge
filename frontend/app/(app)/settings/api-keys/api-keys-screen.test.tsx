import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WorkspaceProvider } from "@/features/auth/providers/workspace-provider";
import { setAccessGrant } from "@/lib/api/access-token";
import { resetActiveWorkspaceForTests } from "@/lib/api/active-workspace";
import type { WorkspaceSummary } from "@/lib/domain/session";
import { SEEDED_USER, issueTokenPair } from "@/mocks/fixtures/users";
import { Harness } from "@/tests/harness";

import { ApiKeysScreen } from "./api-keys-screen";

/**
 * The screen against the real MSW backend: the RBAC gate, the create flow end
 * to end — including the fact that the raw key leaves the DOM — and the
 * revoke confirm. The router is mocked because the assertions are about what
 * the screen renders; the session is faked the way `use-permissions.test.tsx`
 * fakes it, because the gate reads the *selected* workspace's role and this
 * file needs to play both an owner and a viewer. Everything below — hooks,
 * cache, handlers — is the production stack.
 */

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
let params = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/settings/api-keys",
  useSearchParams: () => params,
}));

const session = vi.hoisted(() => ({ workspaces: [] as readonly WorkspaceSummary[] }));

vi.mock("@/features/auth/providers/session-provider", () => ({
  useSession: () => ({ workspaces: session.workspaces }),
}));

function workspaceAs(role: WorkspaceSummary["role"]): WorkspaceSummary[] {
  // The seeded workspace's id, so the handlers resolve the membership the
  // token claims — the *role* is the UI's axis and the mock's gate is
  // overridden per test where it matters.
  return [{ id: SEEDED_USER.workspaceId, name: "Analytical Engine", role }];
}

beforeEach(() => {
  const pair = issueTokenPair(SEEDED_USER.userId);
  setAccessGrant({ token: pair.access_token, expiresAt: Date.now() + pair.expires_in * 1000 });
  session.workspaces = workspaceAs("owner");
  params = new URLSearchParams();
  replace.mockClear();
});

afterEach(resetActiveWorkspaceForTests);

function Providers({ children }: { children: ReactNode }) {
  return (
    <Harness>
      <WorkspaceProvider>{children}</WorkspaceProvider>
    </Harness>
  );
}

async function renderScreen() {
  const view = render(<ApiKeysScreen />, { wrapper: Providers });
  // The seeded live key — once it is on screen, the list is loaded. `All`
  // because an owner's render repeats the name inside the Revoke button's
  // hidden suffix.
  await screen.findAllByText("CI deploy hook");
  return view;
}

describe("ApiKeysScreen", () => {
  it("shows the seeded keys with their states, revoked row included", async () => {
    await renderScreen();

    expect(screen.getByRole("heading", { name: "API keys", level: 1 })).toBeInTheDocument();
    expect(screen.getByText("Legacy importer")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Revoked")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New API key" })).toBeInTheDocument();
  });

  it("keeps the list readable for a viewer but withholds every affordance", async () => {
    session.workspaces = workspaceAs("viewer");

    await renderScreen();

    // The read is open to every role; the writes are not even offered.
    expect(screen.getByText("Legacy importer")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New API key" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Revoke/ })).not.toBeInTheDocument();
  });

  it("creates a key, reveals it once, and drops it from the DOM on Done", async () => {
    const user = userEvent.setup();
    await renderScreen();

    await user.click(screen.getByRole("button", { name: "New API key" }));
    await user.type(screen.getByLabelText(/Name/), "Screen-test key");
    await user.click(screen.getByRole("button", { name: "Create key" }));

    // The reveal dialog holds the one copy of the raw key.
    const reveal = await screen.findByRole("dialog", { name: "Save your API key" });
    const rawKey = within(reveal).getByTestId("api-key-secret").textContent ?? "";
    expect(rawKey).toMatch(/^hf_live_/);

    const done = within(reveal).getByRole("button", { name: "Done" });
    expect(done).toBeDisabled();
    await user.click(within(reveal).getByRole("checkbox"));
    await user.click(done);

    // Closing the dialog is the end of the key: nothing on the page — not the
    // cache-fed table, not a stray attribute — still carries it.
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(document.body.innerHTML).not.toContain(rawKey);

    // The row arrived through the list refetch, key-free.
    expect(await screen.findAllByText("Screen-test key")).not.toHaveLength(0);
  });

  it("revokes behind an explicit confirm that names the key", async () => {
    const user = userEvent.setup();
    await renderScreen();

    // Regex, not the spaced literal: jsdom's accessible-name computation joins
    // the hidden suffix without the space real browsers keep.
    await user.click(screen.getByRole("button", { name: /Revoke.*CI deploy hook/ }));

    const confirm = screen.getByRole("alertdialog", { name: "Revoke this API key?" });
    expect(within(confirm).getByText("CI deploy hook")).toBeInTheDocument();

    await user.click(within(confirm).getByRole("button", { name: "Revoke key" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.getByText("API key revoked")).toBeInTheDocument();
    // Both seeded rows now read Revoked — and the row *stayed*, because the
    // revocation is soft.
    expect(screen.getAllByText("Revoked")).toHaveLength(2);
    expect(screen.getByText("CI deploy hook")).toBeInTheDocument();
  });

  it("opens the create dialog from ?panel=new, for the palette and shared links", async () => {
    params = new URLSearchParams("panel=new");
    render(<ApiKeysScreen />, { wrapper: Providers });

    expect(await screen.findByRole("dialog", { name: "New API key" })).toBeInTheDocument();
  });

  it("ignores a viewer's ?panel=new deep link — a form whose submit can only 403", async () => {
    session.workspaces = workspaceAs("viewer");
    params = new URLSearchParams("panel=new");

    await renderScreen();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
