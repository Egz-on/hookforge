"use client";

import { useQuery } from "@tanstack/react-query";

import { SESSION_ROUTES } from "@/lib/api/client-config";
import { apiRequest } from "@/lib/api/fetcher";
import { meResponseSchema, type MeDto } from "@/lib/api/schemas/me";
import { roleFromString } from "@/lib/domain/capability";
import { SESSION_KEY_NAMESPACE, type WorkspaceSummary } from "@/lib/domain/session";

/**
 * The identity query — the app's only source of an email and a workspace list.
 *
 * `apiRequest`, not `apiFetch` and not the raw `fetch` in `session-client.ts`,
 * and the choice is load-bearing rather than stylistic. It is what attaches the
 * bearer, and it is what runs `401 → refresh → retry once`: a cold tab holds no
 * access token, so this call refreshes first and succeeds on its retry. Through
 * `apiFetch` the same tab would send no bearer at all and render a shell around
 * nobody; through `session-client` it would get neither the handshake nor the
 * 429 `Retry-After` policy.
 *
 * The path is the BFF's, because the browser has no route to the Python API —
 * `next.config.ts` declares no rewrites. See `app/api/session/me/route.ts`.
 */

/** Namespaced under `session`, so identity is droppable without naming every key. */
export const ME_QUERY_KEY = [SESSION_KEY_NAMESPACE, "me"] as const;

/** Stable identity, so a consumer's `useMemo` on `workspaces` does not re-run every render. */
const NO_WORKSPACES: readonly WorkspaceSummary[] = [];

export interface Me {
  readonly email: string;
  readonly workspaces: readonly WorkspaceSummary[];
}

export interface UseMeOptions {
  /**
   * Whether there is a session to ask about. **Not optional**, because the
   * default is the dangerous one: `apiRequest` refreshes when memory holds no
   * token, so an ungated query on `/login` would fire a refresh at the BFF on
   * every visit to the sign-in form and read its 401 as a failed identity load.
   *
   * The caller supplies it rather than this hook reading `useSession()`, because
   * `SessionProvider` is one of the callers and cannot consume its own context.
   */
  enabled: boolean;
}

export interface UseMeResult {
  /** `null` until the query answers — the token names nobody, so there is nothing to guess. */
  email: string | null;
  /** Every membership, in the order `/me` returned them. Empty is a real answer. */
  workspaces: readonly WorkspaceSummary[];
  isLoading: boolean;
  error: Error | null;
}

async function fetchMe(signal: AbortSignal): Promise<Me> {
  const dto = await apiRequest(SESSION_ROUTES.me, {
    signal,
    // This app's own origin, not the API's. `SESSION_ROUTES.me` is a Next route
    // handler, and the default (`"api"`) would prefix `NEXT_PUBLIC_API_BASE_URL`
    // and aim it at a FastAPI that does not route it — breaking identity in
    // exactly the split-origin deployment that variable exists for, and only
    // there, since it is empty under dev, Vitest and Playwright.
    origin: "app",
    // Explicitly unscoped. This is what a client reads *before* it can choose a
    // workspace, so sending the current choice would make the answer depend on
    // one of the things it is being asked for.
    workspaceId: null,
    parse: (data): MeDto => meResponseSchema.parse(data),
  });

  return toMe(dto);
}

/**
 * DTO → view-model, here rather than in `lib/domain/mappers` because that module
 * is the delivery pipeline's and this shape has one consumer.
 *
 * The backend's order is kept rather than re-sorted: `AuthUseCases.me` sorts by
 * `joined_at` and breaks ties on the workspace name, so the first entry is the
 * caller's oldest membership — which is what `Session.workspaceId` means by
 * "default", and re-sorting here would make two places responsible for it.
 */
function toMe(dto: MeDto): Me {
  return {
    email: dto.email,
    workspaces: dto.workspaces.map((membership) => ({
      id: membership.workspace_id,
      name: membership.name,
      // Narrowed here, not in the schema: the wire keeps `role` a plain string
      // so a new backend role cannot break a deployed client, and the floor for
      // a word this build does not know is `viewer` — least privilege, decided
      // once in `roleFromString`.
      role: roleFromString(membership.role),
    })),
  };
}

export function useMe({ enabled }: UseMeOptions): UseMeResult {
  const query = useQuery({
    queryKey: ME_QUERY_KEY,
    // The signal comes from Query, so an unmount cancels the request rather than
    // resolving into a provider that is gone.
    queryFn: ({ signal }) => fetchMe(signal),
    enabled,
  });

  return {
    email: query.data?.email ?? null,
    workspaces: query.data?.workspaces ?? NO_WORKSPACES,
    // `isLoading` and not `isPending`: a disabled query is permanently pending,
    // so a signed-out visitor on `/login` would be reported as still loading
    // forever. `isLoading` is `isPending && isFetching`, which is false there.
    isLoading: query.isLoading,
    error: query.error,
  };
}
