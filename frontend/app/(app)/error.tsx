"use client";

import { ErrorState } from "@/components/feedback/error-state";

/**
 * The console's segment boundary.
 *
 * It catches a throw from any page under `(app)` and — this is the part worth
 * knowing — *not* from `(app)/layout.tsx` or from `shell-root.tsx`. A segment's
 * `error.tsx` renders inside its own layout, so it cannot stand in for the thing
 * that would have rendered it; a failure in the provider stack or the shell
 * escapes to `app/error.tsx` instead, which is why that file still exists and
 * still renders its own `<main>`.
 *
 * The consequence for this one is that the shell is already on screen when it
 * mounts: no landmark, no page gutter, no route home. The sidebar is right
 * there, and `reset()` re-renders only the segment that threw, so a transient failure
 * costs a click instead of a reload that would throw the session's in-memory
 * access token away and spend a refresh rehydrating it.
 *
 * Deliberately absent: the `resetWorkerRegistration()` call `app/error.tsx`
 * makes. That exists because the root boundary is the only thing that can catch
 * a failed MSW registration in `app/(console)/layout.tsx`; the console tree
 * mounts no service worker, so calling it here would be cargo.
 */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  /**
   * A production error message is whatever the thrower happened to put in it,
   * which on the server is routinely a stack, a query, or a URL with a token in
   * it. The digest is the redacted handle Next already logged against, so it is
   * the only thing that both identifies the failure and is safe on screen.
   */
  const detail = process.env.NODE_ENV === "development" ? error.message : null;
  const reference = error.digest ?? "unavailable — client-side error";

  return (
    <div className="mx-auto flex w-full max-w-[620px] flex-col pt-4">
      <ErrorState
        title="This section didn't load"
        description="The page failed while rendering. Retrying re-runs just this part of the console — your session and everything else on screen stay as they are."
        onRetry={reset}
      />

      {/* Outside the alert on purpose. `ErrorState` announces its title and
          description, and a base64 digest read aloud is a string of letters
          nobody can act on — it is a lookup key for a bug report, wanted by the
          eye and not by the ear. */}
      <p className="text-faint mt-4 text-center font-mono text-[12px]">
        Reference: <span className="text-muted">{reference}</span>
      </p>

      {detail ? (
        <pre className="border-hairline bg-panel text-failed mt-4 overflow-x-auto rounded-[10px] border p-3 text-[12px] leading-relaxed">
          {detail}
        </pre>
      ) : null}
    </div>
  );
}
