"use client";

import { useCallback } from "react";

import type { ToastTone } from "@/components/ui/toast";
import { normalizeError, type AppError } from "@/lib/api/errors";

import { useSessionRecheck } from "./use-session-recheck";
import { useToast } from "./use-toast";

/**
 * The one place a failure becomes a sentence.
 *
 * `AppError.detail` is already safe to display, but it is the *service's*
 * wording — a `429` says "Rate limit exceeded", which is true and useless. This
 * maps the kind onto what the person in front of the screen should do about it,
 * and does it once, so two features cannot describe the same 503 differently.
 *
 * It lives in `features/toast/hooks` rather than in `components/` because the
 * dependency rule forbids a component from naming `AppError` at all: a hook
 * unpacks the error, a component renders a string.
 */

export interface ErrorDescription {
  title: string;
  description?: string;
  tone: ToastTone;
}

export function describeError(error: AppError): ErrorDescription {
  switch (error.kind) {
    case "network":
      return {
        tone: "error",
        title: "Connection lost",
        description: "The app could not reach the service. Check your connection and try again.",
      };

    case "rate_limit":
      return {
        // The one failure that fixes itself if the user does nothing, so it is
        // reported as information rather than as something broken.
        tone: "info",
        title: "Too many requests",
        description: retryAdvice(error.retryAfterMs),
      };

    case "auth":
      return {
        tone: "info",
        title: "Signed out",
        description: "Your session ended. Sign in again to continue.",
      };

    case "contract":
      return {
        tone: "error",
        title: "Unexpected response",
        // The detail names the seam ("the server sent data this app cannot
        // read"); the advice is ours, because a stale bundle is the usual cause.
        description: `${error.detail} Reload the page — the app may be out of date.`,
      };

    case "server":
      return { tone: "error", title: "Service trouble", description: error.detail };

    case "forbidden":
      // Named rather than left to the default: "something went wrong" implies a
      // retry might work, and a permission denial is the one failure where it
      // won't. The backend's sentence carries the specific rule ("requires the
      // 'admin' role or higher").
      return { tone: "error", title: "Not permitted", description: error.detail };

    default:
      // `validation`, `not_found`, `conflict`, `unknown` — every one of them is
      // specific to the thing the user just did, and the backend's own sentence
      // is the specific part. A generic title carries the tone; the detail
      // carries the fact.
      return { tone: "error", title: "Something went wrong", description: error.detail };
  }
}

/**
 * Raises the toast, from anything: a rejected promise, a thrown string, an
 * `AppError` that has already been normalised once. `normalizeError` is total, so
 * a call site never has to know which of those it caught.
 *
 * `fallbackTitle` wins when it is given, because a caller that passes one is
 * naming the action that failed ("Could not sign out") and that is strictly more
 * useful than a noun for the failure class. Nothing is lost: the kind's own
 * sentence is still the description.
 */
export function useErrorToast(): (cause: unknown, fallbackTitle?: string) => void {
  const toast = useToast();
  const recheckSession = useSessionRecheck();

  return useCallback(
    (cause: unknown, fallbackTitle?: string) => {
      const error = normalizeError(cause);
      const described = describeError(error);

      /**
       * The 403 self-correction (faza6's stale-role race): a forbidden answer
       * usually means the caller's role changed under an open tab — the claim
       * in memory says admin, the backend just said otherwise. Re-asking `/me`
       * re-derives the capability set, so every gate in the console re-asks
       * within one interaction instead of offering the same doomed button
       * again. Here rather than in a Query-cache global handler, because this
       * hook is already the one place every mutation failure passes through —
       * and the recheck is idempotent and cheap for the rare 403 that is *not*
       * about a role (e.g. an API-key-typed caller on a JWT-only route). Read
       * 403s never reach this funnel; the read hooks call the same recheck
       * themselves.
       */
      if (error.kind === "forbidden") {
        recheckSession();
      }

      toast({
        tone: described.tone,
        title: fallbackTitle ?? described.title,
        description: described.description,
      });
    },
    [toast, recheckSession],
  );
}

/**
 * A wait the user can act on. Rounded up, because "try again in 0 seconds" reads
 * as a bug and rounding down would send them straight into a second 429.
 */
function retryAdvice(retryAfterMs: number | null): string {
  if (retryAfterMs === null) return "Slow down for a moment, then try again.";

  const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  return `Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`;
}
