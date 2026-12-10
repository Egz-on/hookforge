"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { usePersistedPreference } from "@/components/ui/use-persisted-preference";
import { getActiveWorkspace, setActiveWorkspace } from "@/lib/api/active-workspace";
import {
  NO_CAPABILITIES,
  roleToCapabilities,
  type Capability,
  type WorkspaceRole,
} from "@/lib/domain/capability";
import type { WorkspaceSummary } from "@/lib/domain/session";

import { ME_QUERY_KEY } from "../hooks/use-me";
import { useSession } from "./session-provider";

/**
 * Which workspace the console is looking at.
 *
 * The list is not this provider's — it belongs to the identity `/me` returned,
 * and `SessionProvider` owns that query. What lives here is the orthogonal fact:
 * which of those memberships the user has *selected*, what happens to the API
 * adapter when that changes, and how the choice survives a reload.
 *
 * It was a scaffold until `/me` existed. The contract named a workspace in
 * exactly one place — `RegisterResponse` — so this file synthesised a one-item
 * list labelled `Workspace ${id.slice(0, 8)}` and a plain sign-in produced no
 * list at all. Both are gone.
 */

/**
 * Where the selection is remembered, and it is `localStorage` rather than the
 * `hf_ws` cookie this file used to write. That cookie existed for a server render
 * that could read it, and there is none left: the dashboard's identity panel is a
 * client component now, and the two route-group layouts read no cookies at all.
 * A cookie nobody reads is state that only looks like it does something — and it
 * travelled on every request to this origin to achieve it.
 *
 * `usePersistedPreference` also brings what a hand-written cookie did not: the
 * write survives a denied storage API for this session, and a second tab that
 * switches workspace switches this one.
 */
const WORKSPACE_STORAGE_KEY = "hf.workspace";

export interface WorkspaceContextValue {
  /**
   * The selected workspace, or `null` while `/me` is still in flight and for a
   * user with no memberships — which is a real state, since the last one can be
   * removed without deactivating the account.
   */
  workspaceId: string | null;
  /** Every membership `/me` returned. A `readonly` array so a consumer cannot push one in. */
  workspaces: readonly WorkspaceSummary[];
  /**
   * The caller's role in the *selected* workspace — this provider's axis, which
   * is why it lives here and not on the session: switch workspaces and the same
   * person is somebody else. `null` exactly when `workspaceId` is.
   */
  role: WorkspaceRole | null;
  /**
   * `roleToCapabilities(role)`, pre-derived so every gate reads one context.
   * Empty while there is no selection: a console that does not yet know who you
   * are shows you nothing it might have to take back.
   */
  capabilities: ReadonlySet<Capability>;
  setWorkspace(id: string): void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

/**
 * Any string is a candidate id, so there is nothing to validate here — the guard
 * `usePersistedPreference` wants is about the *shape* of a stored value. What
 * actually makes a stored id safe is the membership check below: a value that
 * names a workspace the user does not belong to is ignored, so an edited
 * `localStorage` entry buys a header the backend rejects at worst, and in
 * practice buys nothing at all.
 */
function isStoredId(value: string | null): value is string {
  return typeof value === "string" && value.length > 0;
}

/** The sentinel for "nothing stored". A real id is a UUID, so it cannot collide. */
const NO_SELECTION = "";

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const { workspaces } = useSession();

  const [storedId, setStoredId] = usePersistedPreference(
    WORKSPACE_STORAGE_KEY,
    isStoredId,
    NO_SELECTION,
  );

  /**
   * The stored choice, but only if it is still one of the user's.
   *
   * Membership can be revoked between two visits, and `localStorage` is
   * user-editable besides. Falling back to the first membership — the oldest one,
   * which is the order `/me` sorts in — means a stale entry costs a re-pick
   * rather than a console scoped to a workspace every request will 403 on.
   */
  const selected = useMemo(() => {
    const stored = workspaces.find((workspace) => workspace.id === storedId);
    return stored ?? workspaces[0] ?? null;
  }, [workspaces, storedId]);

  const workspaceId = selected?.id ?? null;

  /**
   * Derived, never stored: the role is whatever `/me` last said about the
   * selected membership, and the capability sets are module constants with
   * stable identities (`roleToCapabilities` returns the same `Set` per role),
   * so gates that depend on this value re-render only when the answer changes.
   */
  const role = selected?.role ?? null;
  const capabilities = role === null ? NO_CAPABILITIES : roleToCapabilities(role);

  // The QueryClient survives route-group remounts. If another tab selected a
  // workspace while this provider was absent, its old cache still belongs to
  // the adapter's previous scope and must pass through the same clearing gate.
  const [readyWorkspaceId, setReadyWorkspaceId] = useState(() =>
    queryClient
      .getQueryCache()
      .getAll()
      .some((query) => query.queryKey[0] !== ME_QUERY_KEY[0])
      ? getActiveWorkspace()
      : workspaceId,
  );

  /**
   * The adapter's copy of the same value, written twice on purpose.
   *
   * The effect alone was too late. React runs **child** effects before parent
   * ones, so every query mounted under this provider fired its request before
   * this line had run — and a request with no `X-Workspace-Id` does not fail
   * loudly: the backend resolves a single-membership caller's default workspace
   * and quietly ignores the switcher. `setWorkspace` below already needed a
   * duplicate synchronous write for the same reason, which fixed one path and
   * left boot exposed.
   *
   * So the value is also written during render, which is what makes it true
   * before any descendant's effect can read it. The two objections to doing that
   * are both answered rather than ignored: the server is guarded explicitly (the
   * setter throws there by design, and a render body runs where an effect does
   * not), and a render React discards is corrected by the effect below, which
   * runs only on the render that actually committed.
   */
  if (typeof window !== "undefined" && getActiveWorkspace() !== workspaceId) {
    setActiveWorkspace(workspaceId);
  }

  // A new workspace must never render with the previous workspace's data.
  // Unmount consumers before cancelling and removing their queries. This also
  // resets local selections/dialogs and applies to storage events or revoked
  // memberships, not just clicks in this tab.
  useEffect(() => {
    setActiveWorkspace(workspaceId);
    if (readyWorkspaceId === workspaceId) return;

    const workspaceQueries = {
      predicate: (query) => query.queryKey[0] !== ME_QUERY_KEY[0],
    } satisfies Parameters<typeof queryClient.cancelQueries>[0];
    let superseded = false;
    void queryClient.cancelQueries(workspaceQueries).then(() => {
      if (superseded) return;
      queryClient.removeQueries(workspaceQueries);
      setReadyWorkspaceId(workspaceId);
    });
    return () => {
      superseded = true;
    };
  }, [workspaceId, readyWorkspaceId, queryClient]);

  const setWorkspace = useCallback(
    (id: string) => {
      setStoredId(id);
      // Written synchronously as well as in the effect above: descendants that
      // fire a request in the same tick as the click (an optimistic mutation,
      // a palette action) must already be scoped to the new workspace. The
      // *invalidation* deliberately does not happen here — see the effect.
      setActiveWorkspace(id);
    },
    [setStoredId],
  );

  const value = useMemo<WorkspaceContextValue>(
    () => ({ workspaceId, workspaces, role, capabilities, setWorkspace }),
    [workspaceId, workspaces, role, capabilities, setWorkspace],
  );

  return (
    <WorkspaceContext.Provider value={value}>
      {readyWorkspaceId === workspaceId ? children : <div role="status">Loading workspace…</div>}
    </WorkspaceContext.Provider>
  );
}

export function useCurrentWorkspace(): WorkspaceContextValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useCurrentWorkspace must be used inside <WorkspaceProvider>.");
  return value;
}
