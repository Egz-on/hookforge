import { QueryProvider } from "@/features/query/providers/query-provider";
import { ToastProvider } from "@/features/toast/providers/toast-provider";

import { MockProvider } from "./mock-provider";

/**
 * The console shell — everything that talks to the API lives under it.
 *
 * The plan put Query and Toast in the *root* layout, and measurement is why they
 * are here instead: mounted at the root they were bundled into `/`, the
 * marketing landing page, which fetches nothing and whose own layout promises
 * exactly that. Theme is genuinely global and stays at the root; server state
 * and toasts belong to the surface that has server state.
 *
 * A route group, so the URL is unchanged (`/lab`, not `/console/lab`). Phase 2's
 * authenticated shell — nav, workspace context, the ⌘K palette — extends this
 * layout rather than adding another provider stack.
 *
 * Order is a dependency order: Query above Toast so a mutation can raise one,
 * and the mock worker innermost because it only has to be ready before the first
 * request, which cannot happen until a child hydrates.
 */
export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  return (
    <QueryProvider>
      <ToastProvider>
        <MockProvider>{children}</MockProvider>
      </ToastProvider>
    </QueryProvider>
  );
}
