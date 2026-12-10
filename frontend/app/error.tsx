"use client";

import { resetWorkerRegistration } from "@/app/(console)/mock-provider";
import { Button } from "@/components/ui/button";
import { LinkButton } from "@/components/ui/link-button";
import { Panel } from "@/components/ui/panel";

/**
 * The segment error boundary. `reset()` re-renders the segment that threw, so a
 * transient failure — a dropped request, a race on first paint — costs a click
 * rather than a full reload that would throw the rest of the app's state away.
 */
export default function RootError({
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

  return (
    <main className="mx-auto flex w-full max-w-[560px] flex-col px-4 py-24 sm:px-6">
      <Panel variant="raised" className="text-center">
        <h1 className="font-display text-text text-[22px] font-semibold tracking-[-0.01em]">
          Something broke on our side
        </h1>

        <p className="text-muted mx-auto mt-3 max-w-[42ch] text-[14px] leading-relaxed">
          The page could not be rendered. Retrying is usually enough; if it is not, quote the
          reference below and we can find this exact failure in the logs.
        </p>

        {detail ? (
          <pre className="border-hairline bg-panel text-failed mt-5 overflow-x-auto rounded-[10px] border p-3 text-left font-mono text-[12px] leading-relaxed">
            {detail}
          </pre>
        ) : null}

        <p className="text-faint mt-5 font-mono text-[12px]">
          Reference:{" "}
          <span className="text-muted">{error.digest ?? "unavailable — client-side error"}</span>
        </p>

        <div className="mt-6 flex flex-wrap justify-center gap-2.5">
          {/* This boundary is the one that catches a failed MSW registration
              (it wraps the (console) layout, and a segment's own error.tsx
              cannot catch its layout). `use()` replays a cached rejection, so
              retrying is only real if the cache is cleared first — a dev-only
              concern the call compiles away in production. */}
          <Button
            size="lg"
            onClick={() => {
              resetWorkerRegistration();
              reset();
            }}
          >
            Try again
          </Button>
          {/* A real anchor, not a button that navigates: the way out of a broken
              segment has to work even if the router is what broke. */}
          <LinkButton href="/" variant="secondary" size="lg" filled={false}>
            Back to home
          </LinkButton>
        </div>
      </Panel>
    </main>
  );
}
