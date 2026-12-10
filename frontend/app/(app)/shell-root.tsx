"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { ErrorState } from "@/components/feedback/error-state";
import { AppShell } from "@/components/shell/app-shell";
import { CommandTrigger } from "@/components/shell/command-trigger";
import { NAV_ITEMS } from "@/components/shell/nav-items";
import { Sidebar } from "@/components/shell/sidebar";
import { TopBar } from "@/components/shell/top-bar";
import { UserMenu } from "@/components/shell/user-menu";
import { WorkspaceSwitcher } from "@/components/shell/workspace-switcher";
import { Skeleton } from "@/components/ui/skeleton";
import { CreateWorkspaceDialog } from "@/features/auth/components/create-workspace-dialog";
import { useLogout } from "@/features/auth/hooks/use-logout";
import { useSession } from "@/features/auth/providers/session-provider";
import { useCurrentWorkspace } from "@/features/auth/providers/workspace-provider";
import { CommandPaletteHost } from "@/features/command/components/command-palette-host";
import {
  useCommandRegistry,
  useRegisterCommands,
  type CommandRegistration,
} from "@/features/command/hooks/use-command-registry";
import { useTheme } from "@/features/theme/hooks/use-theme";
import { DEFAULT_APP_PATH, LOGIN_PATH, safeNextPath } from "@/lib/utils/next-path";

import { writeSidebarWidth, type SidebarWidth } from "./sidebar-preference";
import { useRouteFade } from "./use-route-fade";

/**
 * Where the console's state meets its chrome.
 *
 * Every component under `components/shell/` is pure and prop-driven — that is
 * what lets them be storied and axe-swept without a router, a session or a query
 * client. The consequence is that exactly one file has to hold the wires, and
 * this is it: the only place in `(app)` that reads a context, subscribes to the
 * router, or knows that "log out" is a network call.
 */

/** The palette's headings, in the order the shell registers them. */
const NAVIGATE_GROUP = "Go to";
const CREATE_GROUP = "Create";
const WORKSPACE_GROUP = "Workspace";
const PREFERENCES_GROUP = "Preferences";
const ACCOUNT_GROUP = "Account";

/**
 * The two Phase 3 actions, and why they are URLs rather than callbacks.
 *
 * A palette command cannot open a dialog that lives in a component which is not
 * mounted — "New endpoint" has to work from the deliveries board, where
 * `EndpointsScreen` does not exist. So the command navigates and the screen
 * reads `?panel=` to decide what to open. The side benefit is that both are
 * shareable links.
 */
const NEW_ENDPOINT_PATH = "/endpoints?panel=new";
const SEND_TEST_EVENT_PATH = "/endpoints?panel=send";

export interface ShellRootProps {
  children: ReactNode;
  /**
   * The width the server already rendered, read off `hf_sidebar` by the layout.
   * Required rather than defaulted: a default here is a silent `"expanded"` for
   * any caller that forgets, which is precisely the flash this prop exists to
   * remove and would be invisible in review.
   */
  initialSidebarWidth: SidebarWidth;
}

export function ShellRoot({ children, initialSidebarWidth }: ShellRootProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);

  const { status, session, isIdentityLoading, isSigningOut, retry } = useSession();
  const { workspaceId, workspaces, capabilities, setWorkspace } = useCurrentWorkspace();
  const { resolvedTheme, toggleTheme } = useTheme();
  const { setOpen } = useCommandRegistry();

  /**
   * Seeded from the server's own read of the cookie, so the first client render
   * agrees with the HTML it is hydrating and there is nothing to correct — see
   * `sidebar-preference.ts` for why this is not `usePersistedPreference`.
   *
   * Plain `useState`, which is a real loss and a deliberate one: the old hook was
   * an external store, so a second tab that collapsed the nav collapsed this one
   * live. No browser offers a portable cookie-change event (`CookieStore` is
   * Chromium-only), so with the cookie as the source of truth that goes away —
   * both tabs still *share* the choice, the one that did not make it just honours
   * it on its next load. A synchronised nav in the rare two-tab case is not worth
   * an animated width correction on every load in the common one.
   */
  const [sidebarWidth, setSidebarWidth] = useState<SidebarWidth>(initialSidebarWidth);
  const collapsed = sidebarWidth === "collapsed";

  const toggleCollapsed = useCallback(() => {
    const next: SidebarWidth = collapsed ? "expanded" : "collapsed";
    setSidebarWidth(next);
    writeSidebarWidth(next);
  }, [collapsed]);

  /**
   * Explicit logout owns its destination. The intent lives in SessionProvider
   * because clearing workspace data remounts this shell and would lose a local
   * ref, letting the anonymous gate race `/login` with a second redirect.
   * A failed revoke resets that intent so later session expiry still redirects.
   */
  const { logout: onLogout } = useLogout();

  /**
   * The second gate.
   *
   * `proxy.ts` already turned away anyone with no `hf_sess` cookie, but presence
   * is all that cookie can attest to — it carries one meaningless byte — and the
   * refresh token beside it can be expired, revoked, or already rotated away by
   * another tab. Those all surface here as the boot
   * refresh settling to `anonymous`, and this is what turns that into a
   * navigation instead of a console rendered around nobody.
   *
   * Loading keeps the shell visible without redirecting. The page's queries
   * mount only after identity resolves: a multi-workspace account needs the
   * selected workspace header, which cannot be determined from the token alone.
   */
  useEffect(() => {
    if (status !== "anonymous" || isSigningOut) return;

    // `usePathname` and not the full URL: `useSearchParams` would oblige every
    // consumer of this shell to sit inside a `<Suspense>` boundary during
    // prerender, which means the whole console renders as a fallback on first
    // paint to preserve a query string that is almost never the part worth
    // coming back to.
    const next = safeNextPath(pathname) ?? DEFAULT_APP_PATH;
    router.replace(`${LOGIN_PATH}?next=${encodeURIComponent(next)}`);
  }, [status, isSigningOut, pathname, router]);

  /**
   * Focus follows the route.
   *
   * A client-side navigation replaces the contents of `<main>` while focus stays
   * wherever it was — usually on a nav link in the sidebar — so a screen-reader
   * user is told nothing and a keyboard user's next Tab continues through the
   * chrome rather than into the page that just arrived.
   *
   * The ref is seeded with the current path so the first commit is a no-op: the
   * user has not navigated anywhere yet, and moving focus on first paint would
   * steal it from the browser's own restoration — and from anyone who deep-linked
   * with the keyboard already somewhere deliberate.
   *
   * `preventScroll`, because the router owns scroll restoration and focusing an
   * element scrolls it into view by default; the two would fight on Back.
   * `getElementById` rather than a ref threaded through `AppShell`: `#main` is
   * already the public target of the skip link, so it is the contract, not an
   * internal this is reaching past.
   */
  const renderedPath = useRef(pathname);
  useEffect(() => {
    if (renderedPath.current === pathname) return;
    renderedPath.current = pathname;

    document.getElementById("main")?.focus({ preventScroll: true });
  }, [pathname]);

  // C5: the arriving page fades in on pointer navigations. No remount; see the hook.
  useRouteFade(pathname);

  /**
   * The baseline palette: the four sections, the theme, and the way out.
   *
   * Registered from here rather than declared as a module constant because every
   * one of them closes over something only this component has — the router, the
   * theme toggle, the logout mutation. Phase 3's screens add their own on mount;
   * `useRegisterCommands` keys off a signature of what the palette renders, so
   * this array being a fresh literal every render costs nothing.
   *
   * The theme entry's label names the *effect* rather than the state, which is
   * why it changes when the theme does: "Toggle theme" makes a user guess what
   * they will get, and a palette row is read once and run blind.
   */
  const commands = useMemo<CommandRegistration[]>(
    () => [
      ...NAV_ITEMS.map((item) => ({
        id: `nav:${item.href}`,
        label: `Go to ${item.label}`,
        group: NAVIGATE_GROUP,
        run: () => router.push(item.href),
      })),
      {
        id: "endpoint:new",
        label: "New endpoint",
        disabled: !capabilities.has("endpoints.manage"),
        group: CREATE_GROUP,
        keywords: ["register", "webhook", "url", "subscribe"],
        run: () => router.push(NEW_ENDPOINT_PATH),
      },
      {
        id: "event:send",
        label: "Send test event",
        disabled: !capabilities.has("events.send"),
        group: CREATE_GROUP,
        // "Fire" and "trigger" are what people call this out loud; neither is in
        // the label, and the palette is only useful if it answers the word the
        // user reached for first.
        keywords: ["fire", "trigger", "dispatch", "payload", "idempotency"],
        run: () => router.push(SEND_TEST_EVENT_PATH),
      },
      // Search remains available on phones, where TopBar hides the switcher.
      ...(status === "authenticated"
        ? [
            {
              id: "workspace:new",
              label: "Add workspace",
              group: WORKSPACE_GROUP,
              keywords: ["create", "new", "project", "team"],
              run: () => setCreatingWorkspace(true),
            },
          ]
        : []),
      /**
       * The other way to switch workspace, and below `md` the only one.
       *
       * `TopBar` drops the switcher under that breakpoint for a measured reason —
       * the wordmark, a workspace label, the search trigger and a 44px avatar do
       * not fit a 375px viewport — and the justification it gives is that the
       * switcher "holds a single workspace this phase". `/me` returns every
       * membership now, and selecting one really does re-scope `X-Workspace-Id`,
       * so that premise is gone: without this, a multi-workspace user on a phone
       * has no way to change workspace at all, and every request from that device
       * is pinned to whichever membership resolved first.
       *
       * The palette rather than un-hiding the switcher, because the overlap the
       * breakpoint avoids is real. Entries only when there is a choice to make:
       * one workspace is not a switch, and the current one is not an option.
       */
      ...(workspaces.length > 1
        ? workspaces
            .filter((workspace) => workspace.id !== workspaceId)
            .map((workspace) => ({
              id: `workspace:${workspace.id}`,
              label: `Switch to ${workspace.name}`,
              group: WORKSPACE_GROUP,
              keywords: ["workspace", "switch", "tenant"],
              run: () => setWorkspace(workspace.id),
            }))
        : []),
      /**
       * The Phase 6 settings sections, gated the way the sidebar's sub-nav is:
       * a command that could only land on a denied state is noise, so the
       * admin-only two appear only when the capability does. API keys is every
       * role's, so it is unconditional. The gate is the capability set — the
       * same answer `useCan` gives — never a role string (faza6 decision #1),
       * and it is UX, not authorization: the page's own gate and the backend's
       * 403 stand regardless.
       */
      ...(capabilities.has("members.read")
        ? [
            {
              id: "nav:/settings/members",
              label: "Go to Members",
              group: NAVIGATE_GROUP,
              keywords: ["team", "roles", "invite", "people"],
              run: () => router.push("/settings/members"),
            },
          ]
        : []),
      ...(capabilities.has("audit.read")
        ? [
            {
              id: "nav:/settings/audit",
              label: "Go to Audit log",
              group: NAVIGATE_GROUP,
              keywords: ["history", "who", "activity", "trail"],
              run: () => router.push("/settings/audit"),
            },
          ]
        : []),
      {
        id: "nav:/settings/api-keys",
        label: "Go to API keys",
        group: NAVIGATE_GROUP,
        keywords: ["credentials", "secret", "token", "integration"],
        run: () => router.push("/settings/api-keys"),
      },
      {
        id: "theme:toggle",
        label: `Switch to ${resolvedTheme === "dark" ? "light" : "dark"} theme`,
        group: PREFERENCES_GROUP,
        keywords: ["theme", "dark", "light", "appearance"],
        // Keyboard-initiated, so the switch is instant: no crossfade.
        run: () => toggleTheme({ instant: true }),
      },
      {
        id: "session:logout",
        label: "Log out",
        group: ACCOUNT_GROUP,
        // The words a user reaches for that are not in the label. "Sign out" is
        // the one every other console taught them.
        keywords: ["sign out", "exit", "session"],
        run: onLogout,
      },
    ],
    [
      router,
      resolvedTheme,
      toggleTheme,
      onLogout,
      workspaces,
      workspaceId,
      capabilities,
      setWorkspace,
      status,
    ],
  );

  useRegisterCommands(commands);

  const currentWorkspace = workspaces.find((workspace) => workspace.id === workspaceId) ?? null;

  return (
    <>
      <AppShell
        topBar={
          <TopBar
            workspaceSwitcher={
              <WorkspaceSwitcher
                current={currentWorkspace}
                workspaces={workspaces}
                onSelect={setWorkspace}
                onAdd={() => setCreatingWorkspace(true)}
              />
            }
            commandTrigger={<CommandTrigger onOpen={() => setOpen(true)} />}
            userMenu={
              <UserMenu
                // `session?.email`, not the hint prop: after a logout the
                // provider drops the identity, and a menu still showing an
                // address is how somebody concludes they are still signed in.
                email={session?.email ?? null}
                theme={resolvedTheme}
                onToggleTheme={() => toggleTheme()}
                onLogout={onLogout}
              />
            }
          />
        }
        sidebar={
          <Sidebar
            items={NAV_ITEMS}
            collapsed={collapsed}
            onToggleCollapsed={toggleCollapsed}
            currentPath={pathname}
          />
        }
      >
        {/* The console's chrome stays up while the session cannot be
            established: the nav, the theme and the palette need no token, and
            replacing the whole page with an error would throw away the one
            affordance — a retry — that this state exists to offer. */}
        {status === "unavailable" ? (
          <ErrorState
            title="Cannot reach Hookforge"
            description="Your session is still valid — the app just could not check it. This is usually the API restarting."
            onRetry={retry}
            retryLabel="Try again"
          />
        ) : status !== "authenticated" || isIdentityLoading ? (
          <div role="status" aria-label="Loading workspace" className="flex flex-col gap-6">
            <Skeleton className="w-48" />
            <Skeleton variant="block" className="h-64" />
          </div>
        ) : (
          children
        )}
      </AppShell>

      {/* Outside the shell grid because it is a Radix portal either way — it
          renders to `<body>` when open and to nothing when closed, so nesting it
          in a grid item would only make it look like a layout participant. */}
      <CommandPaletteHost />
      <CreateWorkspaceDialog
        open={creatingWorkspace}
        onOpenChange={setCreatingWorkspace}
        onCreated={() => router.push(DEFAULT_APP_PATH)}
      />
    </>
  );
}
