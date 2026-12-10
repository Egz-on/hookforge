import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useSession } from "@/features/auth/providers/session-provider";
import { useCurrentWorkspace } from "@/features/auth/providers/workspace-provider";
import { useCommandRegistry } from "@/features/command/hooks/use-command-registry";
import { useToast } from "@/features/toast/hooks/use-toast";

import { AppProviders } from "./providers";

/**
 * Every context in the stack, read from one component. Each of these hooks
 * throws by name when its provider is missing, so a reordering that dropped one
 * fails here with the reason rather than with a null-context TypeError three
 * layers down.
 */
function Consumer() {
  const { status, session } = useSession();
  const { workspaceId } = useCurrentWorkspace();
  const { open } = useCommandRegistry();
  const toast = useToast();

  return (
    <dl>
      <dt>status</dt>
      <dd>{status}</dd>
      <dt>email</dt>
      <dd>{session?.email ?? "no email"}</dd>
      <dt>workspace</dt>
      <dd>{workspaceId ?? "no workspace"}</dd>
      <dt>palette</dt>
      <dd>{open ? "open" : "closed"}</dd>
      <dt>toast</dt>
      <dd>{typeof toast}</dd>
    </dl>
  );
}

describe("AppProviders", () => {
  it("mounts every context the console reads", async () => {
    render(
      <AppProviders>
        <Consumer />
      </AppProviders>,
    );

    expect(screen.getByText("closed")).toBeInTheDocument();
    expect(screen.getByText("function")).toBeInTheDocument();

    // No refresh cookie in a Vitest run, so the boot refresh settles to nobody —
    // which is also what proves the session provider actually booted.
    await waitFor(() => expect(screen.getByText("anonymous")).toBeInTheDocument());
  });

  /**
   * The phase plan puts `SessionProvider` outermost, and this is why it cannot
   * be: `signOut` empties the query cache the departing user's token authorised,
   * so the session provider calls `useQueryClient()` and must sit *under* the
   * client. A render is the cheapest possible proof — `useQueryClient` throws on
   * mount rather than degrading, so the wrong order is a thrown error and not a
   * subtle bug.
   *
   * The order is load-bearing a second way now: `WorkspaceProvider` reads its
   * membership list off `useSession()`, so it has to sit *under* the session too.
   * With nobody signed in there is no identity to read and both read as absent —
   * which is the assertion, because inventing a workspace for an anonymous
   * visitor is the failure this stack used to have when a cookie supplied one.
   */
  it("has no identity to offer before a session exists", async () => {
    render(
      <AppProviders>
        <Consumer />
      </AppProviders>,
    );

    await waitFor(() => expect(screen.getByText("anonymous")).toBeInTheDocument());
    expect(screen.getByText("no email")).toBeInTheDocument();
    expect(screen.getByText("no workspace")).toBeInTheDocument();
  });
});
