import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RunOptions } from "axe-core";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WorkspaceProvider } from "@/features/auth/providers/workspace-provider";
import { CommandRegistryProvider } from "@/features/command/providers/command-registry-provider";
import { QueryProvider } from "@/features/query/providers/query-provider";
import { ThemeProvider } from "@/features/theme/hooks/use-theme";
import type { SessionStatus } from "@/lib/domain/session";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { SIDEBAR_COOKIE, type SidebarWidth } from "./sidebar-preference";
import { ShellRoot } from "./shell-root";

/** Radix portals its overlays to `<body>`, outside every landmark axe knows about. */
const OVERLAY_AXE: RunOptions = {
  rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
};

const WORKSPACE_ID = "9e0c0000-0000-4000-8000-000000000001";
const WORKSPACE_NAME = "Analytical Engine";
const EMAIL = "ada@example.dev";

/** The router and the session — the two contexts that would otherwise put a network call mid-render. */
const state = vi.hoisted(() => ({
  pathname: "/dashboard",
  status: "authenticated" as SessionStatus,
  isIdentityLoading: false,
  isSigningOut: false,
  replace: vi.fn(),
  push: vi.fn(),
  logout: vi.fn(),
  /** Overridden by the multi-workspace cases; one membership is the default. */
  workspaces: null as { id: string; name: string }[] | null,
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
  usePathname: () => state.pathname,
}));

/**
 * `WorkspaceProvider` reads this context too — the membership list arrives with
 * the identity, so the workspace it offers is the session's — which is why the
 * fake has to answer `workspaces` and not only `session`.
 */
vi.mock("@/features/auth/providers/session-provider", () => ({
  useSession: () => ({
    status: state.status,
    session:
      state.status === "authenticated"
        ? { userId: "usr_1", email: EMAIL, workspaceId: WORKSPACE_ID, expiresAt: new Date() }
        : null,
    workspaces:
      state.status === "authenticated"
        ? (state.workspaces ?? [{ id: WORKSPACE_ID, name: WORKSPACE_NAME }])
        : [],
    isIdentityLoading: state.isIdentityLoading,
    isSigningOut: state.isSigningOut,
    beginSession: vi.fn(),
    signOut: vi.fn(),
  }),
}));

vi.mock("@/features/auth/hooks/use-logout", () => ({
  useLogout: () => ({ logout: state.logout, isPending: false }),
}));

beforeEach(() => {
  state.pathname = "/dashboard";
  state.status = "authenticated";
  state.isIdentityLoading = false;
  state.isSigningOut = false;
  state.workspaces = null;
  state.replace.mockClear();
  state.push.mockClear();
  state.logout.mockClear();
});

/** Cookies are document state, and `tests/setup.ts` clears storage rather than the jar. */
afterEach(() => {
  document.cookie = `${SIDEBAR_COOKIE}=; Path=/; Max-Age=0`;
});

/**
 * `QueryProvider` is in the tree because `WorkspaceProvider` invalidates through
 * the query client on a switch. The theme, workspace and command registry
 * providers are the real ones, because the thing under test *is* the wiring
 * between them.
 */
function tree(children: ReactNode, sidebarWidth: SidebarWidth = "expanded") {
  return (
    <ThemeProvider>
      <QueryProvider>
        <WorkspaceProvider>
          <CommandRegistryProvider>
            <ShellRoot initialSidebarWidth={sidebarWidth}>{children}</ShellRoot>
          </CommandRegistryProvider>
        </WorkspaceProvider>
      </QueryProvider>
    </ThemeProvider>
  );
}

function renderShell(children: ReactNode = <p>Dashboard body</p>) {
  return render(tree(children));
}

async function openPalette(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /Search/ }));
  return screen.findByRole("dialog");
}

describe("ShellRoot", () => {
  it.each(["session", "identity"])("waits for %s before mounting page queries", async (phase) => {
    state.status = phase === "session" ? "loading" : "authenticated";
    state.isIdentityLoading = phase === "identity";
    state.workspaces = [];
    const Page = vi.fn(() => <p>Workspace page</p>);
    const { rerender } = renderShell(<Page />);

    expect(screen.getByRole("navigation", { name: "Main" })).toBeVisible();
    expect(screen.getByRole("status", { name: "Loading workspace" })).toBeVisible();
    expect(Page).not.toHaveBeenCalled();

    state.status = "authenticated";
    state.isIdentityLoading = false;
    state.workspaces = null;
    rerender(tree(<Page />));

    expect(await screen.findByText("Workspace page")).toBeVisible();
    expect(screen.queryByRole("status", { name: "Loading workspace" })).not.toBeInTheDocument();
  });

  it("opens Add workspace from the menu with focus in the name field", async () => {
    const user = userEvent.setup();
    renderShell();

    await user.click(screen.getByRole("button", { name: `Workspace: ${WORKSPACE_NAME}` }));
    await user.click(screen.getByRole("menuitem", { name: "Add workspace" }));

    expect(await screen.findByRole("dialog", { name: "Add workspace" })).toBeVisible();
    await waitFor(() => expect(screen.getByLabelText(/Workspace name/)).toHaveFocus());

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Add workspace" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: `Workspace: ${WORKSPACE_NAME}` })).toHaveFocus();
    });
  });

  it.each([0, 1])("opens Add workspace from Search with %i existing workspaces", async (count) => {
    state.workspaces = count === 0 ? [] : null;
    const user = userEvent.setup();
    renderShell();
    await openPalette(user);

    await user.click(screen.getByRole("option", { name: "Add workspace" }));

    expect(await screen.findByRole("dialog", { name: "Add workspace" })).toBeVisible();
    expect(screen.queryByRole("dialog", { name: "Command palette" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText(/Workspace name/)).toHaveFocus());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("button", { name: /Search/ })).toHaveFocus());
  });

  it("fills every slot the shell leaves open", () => {
    renderShell();

    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: `Workspace: ${WORKSPACE_NAME}` }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Search/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Account menu for ${EMAIL}` })).toBeInTheDocument();
    expect(screen.getByText("Dashboard body")).toBeInTheDocument();
  });

  it("marks the section the current path belongs to", () => {
    state.pathname = "/deliveries/dlv_9f2c41";
    renderShell();

    expect(screen.getByRole("link", { name: "Deliveries" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  /**
   * A cookie and not `localStorage`, because the server has to be able to read
   * it — see `sidebar-preference.ts`. The value stays legible in devtools:
   * `hf_sidebar=collapsed` says which way round it is where `true` would need
   * the reader to guess.
   */
  it("persists the sidebar width where the next request will carry it", async () => {
    const user = userEvent.setup();
    renderShell();

    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));

    expect(document.cookie).toContain(`${SIDEBAR_COOKIE}=collapsed`);
    expect(await screen.findByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
  });

  /** The way back, which a write-only cookie would pass the test above without. */
  it("persists the way back out of collapsed", async () => {
    const user = userEvent.setup();
    render(tree(<p>Dashboard body</p>, "collapsed"));

    await user.click(screen.getByRole("button", { name: "Expand sidebar" }));

    expect(document.cookie).toContain(`${SIDEBAR_COOKIE}=expanded`);
  });

  /**
   * The prop is the whole point of the cookie: whatever the layout read off the
   * request is what the *first* render draws, with no correction to animate.
   */
  it("opens at the width it was handed", () => {
    render(tree(<p>Dashboard body</p>, "collapsed"));

    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
  });

  /**
   * The claim the gap in `docs/frontend/faza2.md` was about, asserted against the
   * only thing a unit test can see of it: the markup the server produces.
   *
   * jsdom cannot hydrate, so this does not prove the browser never paints the
   * wide nav — `tests/e2e/sidebar.spec.ts` is what watches for that. What it does
   * prove is the half that used to be impossible: the collapsed width is in the
   * HTML before any script runs, so there is no stored value left for the client
   * to discover a render later.
   */
  it("renders the collapsed width into the server's own HTML", () => {
    const html = renderToStaticMarkup(tree(<p>Dashboard body</p>, "collapsed"));

    expect(html).toContain("w-[68px]");
    expect(html).not.toContain("w-[236px]");
  });

  it("registers the baseline commands the palette offers", async () => {
    const user = userEvent.setup();
    renderShell();
    await openPalette(user);

    for (const label of [
      "Go to Endpoints",
      "Go to Deliveries",
      "Go to Analytics",
      "Go to Settings",
      "Log out",
    ]) {
      expect(screen.getByRole("option", { name: label })).toBeInTheDocument();
    }

    // Named by its effect rather than its state: a palette row is read once and
    // run blind, so "Toggle theme" would make the user guess what they get. With no
    // stored choice the shell resolves DEFAULT_THEME ("light", Paper), so the
    // command offers the other theme.
    expect(screen.getByRole("option", { name: "Switch to dark theme" })).toBeInTheDocument();
  });

  /**
   * The palette is the only way to change workspace below `md`, where `TopBar`
   * drops the switcher because four slots do not fit a 375px viewport. Without
   * these rows a multi-workspace user on a phone is pinned to whichever
   * membership resolved first, with every request scoped to it.
   */
  it("offers a palette row for each workspace the user is not already in", async () => {
    state.workspaces = [
      { id: WORKSPACE_ID, name: WORKSPACE_NAME },
      { id: "9e0c0000-0000-4000-8000-000000000002", name: "Signal Room" },
    ];

    const user = userEvent.setup();
    renderShell();
    await openPalette(user);

    expect(screen.getByRole("option", { name: "Switch to Signal Room" })).toBeInTheDocument();
    // Not the current one: switching to where you already are is not a command.
    expect(
      screen.queryByRole("option", { name: `Switch to ${WORKSPACE_NAME}` }),
    ).not.toBeInTheDocument();
  });

  it("offers no workspace rows when there is no choice to make", async () => {
    const user = userEvent.setup();
    renderShell();
    await openPalette(user);

    expect(screen.queryByRole("option", { name: /^Switch to .*(Engine|Room)$/ })).toBeNull();
  });

  it("runs the command it was registered with, not a stale closure", async () => {
    const user = userEvent.setup();
    renderShell();
    await openPalette(user);

    await user.click(screen.getByRole("option", { name: "Go to Analytics" }));

    expect(state.push).toHaveBeenCalledWith("/analytics");
  });

  /**
   * The gate in `proxy.ts` only checked that a cookie was present. This is the
   * check that actually holds: the boot refresh settled to `anonymous`, so the
   * cookie was there and the session behind it was not.
   */
  it("leaves for the login screen when the session settles to anonymous", async () => {
    state.pathname = "/deliveries";
    state.status = "loading";
    const { rerender } = renderShell();

    expect(state.replace).not.toHaveBeenCalled();

    state.status = "anonymous";
    rerender(tree(<p>Dashboard body</p>));

    await waitFor(() => {
      expect(state.replace).toHaveBeenCalledWith("/login?next=%2Fdeliveries");
    });
  });

  /**
   * An explicit logout owns its own destination — `useLogout` replaces to
   * `/login` once the revoke settles. Without the guard both would fire on the
   * same state change and whichever landed last would decide whether the URL
   * carried a `?next=` pointing back at the page the user chose to leave.
   */
  it("does not race the logout mutation for the redirect", async () => {
    const user = userEvent.setup();
    const { rerender } = renderShell();
    await openPalette(user);

    await user.click(screen.getByRole("option", { name: "Log out" }));
    expect(state.logout).toHaveBeenCalledOnce();

    state.isSigningOut = true;
    state.status = "anonymous";
    rerender(tree(<p>Dashboard body</p>));

    await screen.findByRole("button", { name: "Search" });
    await waitFor(() => expect(state.replace).not.toHaveBeenCalled());
  });

  it("preserves the logout destination when workspace cleanup remounts the shell", () => {
    state.status = "anonymous";
    state.isSigningOut = true;

    renderShell();

    expect(state.replace).not.toHaveBeenCalled();
  });

  /**
   * A client navigation swaps the contents of `<main>` while focus stays on the
   * nav link that was clicked — so it has to be moved, and moved only *after* a
   * navigation. Taking it on first paint would steal it from a deep link that
   * arrived with the keyboard already somewhere deliberate.
   */
  it("moves focus to the content region on a route change and not before", async () => {
    const { rerender } = renderShell();
    const main = document.getElementById("main");

    expect(document.activeElement).not.toBe(main);

    state.pathname = "/analytics";
    rerender(tree(<p>Analytics body</p>));

    await waitFor(() => expect(document.activeElement).toBe(main));
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = renderShell();

    await expectNoAxeViolations(container, OVERLAY_AXE);
    restore();
  });
});
