import type { ReactNode } from "react";

import { SessionProvider } from "@/features/auth/providers/session-provider";
import { WorkspaceProvider } from "@/features/auth/providers/workspace-provider";
import { CommandRegistryProvider } from "@/features/command/providers/command-registry-provider";
import { IntlProvider } from "@/features/i18n/providers/intl-provider";
import { QueryProvider } from "@/features/query/providers/query-provider";
import { ToastProvider } from "@/features/toast/providers/toast-provider";

/**
 * The authenticated provider stack, in one place so `(auth)` and `(app)` cannot
 * drift into two subtly different ones.
 *
 * A server component: `children` arrives as a prop and is never rendered by any
 * of the client providers below it, so a page under this tree stays a server
 * component even though five contexts wrap it. That is the same trick
 * `app/layout.tsx` uses for `ThemeProvider`, and it is what keeps the dashboard
 * out of the client bundle.
 *
 * Theme is pointedly *not* here. It is mounted at the root because every route
 * — marketing included — reads `data-theme`, and hoisting the rest of this stack
 * up there would bundle TanStack Query and Radix Toast into a landing page that
 * fetches nothing.
 */

/**
 * The order is a dependency order, and it inverts the phase plan.
 *
 * `docs/frontend/faza2.md` writes `SessionProvider → WorkspaceProvider →
 * QueryClientProvider`, with the session outermost. That cannot compile:
 * `SessionProvider.signOut` calls `queryClient.clear()` — emptying the cache a
 * departing user's token authorised is the whole point of signing out — so it
 * calls `useQueryClient()` and must sit *under* the query client. The same is
 * true of every auth hook: login, register and logout are mutations, and a
 * mutation outside `QueryClientProvider` throws on mount rather than degrading.
 *
 * Toast follows Query for the reason `app/(console)/layout.tsx` already records:
 * a mutation has to be able to raise one. Session then precedes Workspace, and
 * that is now a hard dependency rather than a tidy reading order: the membership
 * list arrives with the identity `SessionProvider` queries, and
 * `WorkspaceProvider` calls `useSession()` to read it. The registry is innermost
 * because it is the only context in this stack that changes on a route
 * transition — every screen that mounts registers its own commands, and each of
 * those is a state update in whichever provider owns it. Innermost keeps that
 * churn from re-rendering the session and the query cache above it.
 *
 * Nothing is passed in. This stack used to take an `identity` decoded from a
 * cookie by whichever layout mounted it; identity is a query now, so both
 * layouts are one element and no prop.
 */
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    // Intl outermost: a static value with no dependencies on — and no
    // subscribers among — the providers below, so it can never re-render them.
    <IntlProvider>
      <QueryProvider>
        <ToastProvider>
          <SessionProvider>
            <WorkspaceProvider>
              <CommandRegistryProvider>{children}</CommandRegistryProvider>
            </WorkspaceProvider>
          </SessionProvider>
        </ToastProvider>
      </QueryProvider>
    </IntlProvider>
  );
}
