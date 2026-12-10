"use client";

import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { type AppError } from "@/lib/api/errors";
import { sessionRegister } from "@/lib/api/session-client";
import { DEFAULT_APP_PATH, safeNextPath } from "@/lib/utils/next-path";

import { useSession } from "../providers/session-provider";
import type { RegisterValues } from "../schemas";

import { useAuthMutationState, type AuthMutation, type AuthMutationOptions } from "./use-login";

/**
 * Register, and be signed in when it returns.
 *
 * The phase plan has this hook *chaining* a login, because `POST /auth/register`
 * answers with `RegisterResponse` and no tokens. It does not chain here: the BFF
 * route does it (see `app/api/session/register/route.ts`), which means the
 * password crosses the network once instead of twice and there is no window in
 * which the account exists but the browser is not signed in. From this side the
 * two flows are one call that returns a grant, which is why `useLogin` and this
 * hook are the same shape.
 */
export function useRegister(options: AuthMutationOptions = {}): AuthMutation<RegisterValues> {
  const router = useRouter();
  const { beginSession } = useSession();

  const mutation = useMutation({
    mutationFn: (values: RegisterValues) => sessionRegister(values),
    onSuccess: (grant) => {
      beginSession(grant);
      router.replace(safeNextPath(options.next) ?? DEFAULT_APP_PATH);
    },
  });

  return useAuthMutationState(mutation, registerBanner);
}

/**
 * A 409 (`UserAlreadyExistsError`) never reaches this function — `normalizeError`
 * routes it onto the email field, which is where the user can act on it. What is
 * left is the rarer, more confusing case below.
 */
function registerBanner(error: AppError): string {
  // The account was created and the chained login was refused. Saying "invalid
  // email or password" here would be a lie about a password the backend just
  // accepted, and would send the user to create the account a second time.
  if (error.kind === "auth") {
    return "Your account was created, but signing in failed. Try logging in.";
  }

  return error.detail;
}
