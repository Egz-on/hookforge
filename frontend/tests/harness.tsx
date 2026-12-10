import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";
import { afterEach } from "vitest";

import { QueryProvider } from "@/features/query/providers/query-provider";
import { ToastProvider } from "@/features/toast/providers/toast-provider";
import { resetAccessGrantForTests, setAccessGrant } from "@/lib/api/access-token";
import { resetRefreshStateForTests } from "@/lib/api/auth-refresh";

/**
 * The provider stack a Phase 3 hook actually needs, and a session for it to run
 * under.
 *
 * The real `QueryProvider` rather than a bespoke `QueryClient`, so the
 * assertions run against the app's own defaults — retries off under test above
 * all, which is what stops a deliberate 422 from being retried three times with
 * backoff and timing the test out. `ToastProvider` because every mutation in the
 * slice raises one on failure, and `useToast` throws rather than degrading when
 * its context is missing.
 *
 * Deliberately *not* the whole `AppProviders`: `SessionProvider` and
 * `WorkspaceProvider` would each fire their own queries, and a test about an
 * optimistic endpoint insert would then be waiting on `/me`.
 */

let client: QueryClient | null = null;

function CaptureClient() {
  const queryClient = useQueryClient();
  // In an effect rather than during render: a render can be discarded, and this
  // handle is only wanted for a tree that actually mounted.
  useEffect(() => {
    client = queryClient;
  }, [queryClient]);
  return null;
}

export function Harness({ children }: { children: ReactNode }) {
  return (
    <QueryProvider>
      <ToastProvider>
        <CaptureClient />
        {children}
      </ToastProvider>
    </QueryProvider>
  );
}

/** The client the last `Harness` mounted, for tests that assert on the cache. */
export function harnessClient(): QueryClient {
  if (client === null) throw new Error("No Harness has mounted yet.");
  return client;
}

/**
 * A live access token in the module store.
 *
 * `apiRequest` refreshes when memory holds none, so without this every query in
 * a test would first go round the BFF refresh — turning a two-line assertion
 * about a delivery list into a test of the session layer, which
 * `use-me.test.tsx` already owns.
 *
 * The token is never decoded by anything under test here; only its presence and
 * its deadline matter.
 */
export function authenticateForTests(): void {
  setAccessGrant({ token: "test-access-token", expiresAt: Date.now() + 900_000 });
}

/**
 * The browser query client is a per-session singleton by design, which means it
 * also survives between tests: without clearing it a cached fresh result would
 * satisfy the next test's query and its handler would never run.
 */
afterEach(() => {
  client?.clear();
  resetAccessGrantForTests();
  resetRefreshStateForTests();
});
