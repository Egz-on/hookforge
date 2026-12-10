"use client";

import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useMemo } from "react";

import { normalizeError, type AppError } from "@/lib/api/errors";
import { sessionLogin } from "@/lib/api/session-client";
import { DEFAULT_APP_PATH, safeNextPath } from "@/lib/utils/next-path";

import { useSession } from "../providers/session-provider";
import type { LoginValues } from "../schemas";

/**
 * The login mutation: the form's only connection to the network.
 *
 * A `useMutation` rather than a bare async call so the pending state, the error
 * and the reset all come from one place that TanStack keeps consistent — and so
 * the "mutations are never retried" default applies. Retrying a login would send
 * a password twice and spend one of the backend's rate-limit tokens for nothing.
 */

/**
 * What both auth forms consume. Primitives only: `components/**` may not import
 * `lib/api`, so an `AppError` cannot appear in a component's props — the hook
 * unpacks it and hands over strings.
 */
export interface AuthMutation<TValues> {
  submit(values: TValues): void;
  isPending: boolean;
  /** The `role="alert"` banner's copy. `null` when the failure belongs on a field instead. */
  errorMessage: string | null;
  fieldErrors: Record<string, string>;
  reset(): void;
}

/** Stable identity, so a form's effects do not re-run on every keystroke. */
const NO_FIELD_ERRORS: Record<string, string> = {};

export interface AuthMutationOptions {
  /** The `?next=` the gate in `proxy.ts` put there. Validated, never trusted. */
  next?: string | null;
}

export function useLogin(options: AuthMutationOptions = {}): AuthMutation<LoginValues> {
  const router = useRouter();
  const { beginSession } = useSession();

  const mutation = useMutation({
    mutationFn: (values: LoginValues) => sessionLogin(values),
    onSuccess: (grant) => {
      // Session first, navigation second: `(app)` renders against `useSession`,
      // and arriving there before the token is in memory would paint one frame of
      // the signed-out shell and fire every dashboard query without a bearer.
      beginSession(grant);
      // `replace`, not `push`: leaving `/login` in the history means Back lands on
      // a form that the gate immediately bounces away from again.
      router.replace(safeNextPath(options.next) ?? DEFAULT_APP_PATH);
    },
  });

  return useAuthMutationState(mutation, loginBanner);
}

/**
 * The one message for every rejected credential.
 *
 * Deliberately does not distinguish "no such account" from "wrong password",
 * whatever the backend's detail says: telling an attacker which of the two it was
 * turns the login form into an account-enumeration oracle, and the person who
 * genuinely mistyped is helped by neither answer.
 */
function loginBanner(error: AppError): string {
  if (error.kind === "auth") return "Invalid email or password.";
  return error.detail;
}

/**
 * The shared unpacking: an `AppError` becomes either field messages or one
 * banner sentence, never both. A field error the form can point at is strictly
 * more useful than the same words in a banner above it, so `fields` wins when it
 * has anything in it.
 *
 * Exported for `useRegister`, which is the same mutation with an extra input and
 * different copy — and which must not grow a second, subtly different, opinion
 * about where a validation message belongs.
 */
export function useAuthMutationState<TValues>(
  mutation: {
    mutate: (values: TValues) => void;
    reset: () => void;
    isPending: boolean;
    error: Error | null;
  },
  banner: (error: AppError) => string,
): AuthMutation<TValues> {
  const { mutate, reset, isPending, error } = mutation;

  // Memoised on the raw error: `normalizeError` is total but not free, and a
  // fresh `fields` object every render would restart any effect watching it.
  const failure = useMemo(() => (error === null ? null : normalizeError(error)), [error]);

  const fieldErrors = useMemo(
    () => (failure !== null && failure.hasFieldErrors ? { ...failure.fields } : NO_FIELD_ERRORS),
    [failure],
  );

  return {
    submit: mutate,
    isPending,
    errorMessage: failure === null || failure.hasFieldErrors ? null : banner(failure),
    fieldErrors,
    reset,
  };
}
