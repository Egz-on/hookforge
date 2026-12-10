/**
 * Which workspace this document's requests are scoped to.
 *
 * A module holder for the same reason `access-token.ts` is one: the fetcher is
 * not a React component, and every call site that has to be *handed* a workspace
 * id is a call site that can forget — with a failure mode that is worse than a
 * missing token, because a request with no `X-Workspace-Id` does not fail. The
 * backend resolves a single-membership caller's workspace itself and 400s only a
 * multi-membership one, so a forgotten header reads the *default* workspace and
 * silently ignores the switcher for everyone who has one workspace.
 *
 * `WorkspaceProvider` owns the value and writes it here; `apiRequest` reads it as
 * the default for its `workspaceId` option, which a caller may still override —
 * `useMe` passes `null`, because asking "what do I belong to" must not itself be
 * scoped to one of the answers.
 *
 * No subscription, unlike the access token. Nothing renders off this: React reads
 * the selection from the provider that owns it, and the store exists purely so a
 * request made outside React still carries the right scope.
 */

let activeWorkspaceId: string | null = null;
let workspaceVersion = 0;

/**
 * Module scope is per *process* on the server and per *document* in the browser.
 * The token store guards that difference because a leaked token is a credential;
 * this one is not, but a workspace id written during one visitor's render and
 * read during the next one's would scope a request to somebody else's data,
 * which is the same bug with the same shape.
 */
export function setActiveWorkspace(id: string | null): void {
  if (typeof window === "undefined") {
    throw new Error(
      "setActiveWorkspace was called on the server. The active workspace is per-document state and must never be held in a shared server module.",
    );
  }

  if (activeWorkspaceId !== id) workspaceVersion += 1;
  activeWorkspaceId = id;
}

export function getActiveWorkspace(): string | null {
  return activeWorkspaceId;
}

/** A generation, not just an ID: leaving and returning must cancel stale work too. */
export function getWorkspaceVersion(): number {
  return workspaceVersion;
}

export function invalidateWorkspaceWork(): void {
  workspaceVersion += 1;
}

export function assertWorkspaceVersion(version: number): void {
  if (version !== workspaceVersion) throw new Error("The active workspace changed.");
}

/** Test seam, and what `signOut` would need if this ever outlived a session. */
export function resetActiveWorkspaceForTests(): void {
  activeWorkspaceId = null;
  workspaceVersion += 1;
}
