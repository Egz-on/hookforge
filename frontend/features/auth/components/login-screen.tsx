"use client";

import Link from "next/link";

import { useLogin } from "../hooks/use-login";

import { AuthCard } from "./auth-card";
import { LoginForm } from "./login-form";

export interface LoginScreenProps {
  /** The `?next=` the gate bounced the visitor off. Validated by the mutation. */
  next?: string | null;
}

export function LoginScreen({ next = null }: LoginScreenProps) {
  const { submit, isPending, errorMessage, fieldErrors } = useLogin({ next });

  // `next` rides along to the register screen: someone who deep-linked into the
  // console, got bounced here, and then decides they have no account at all
  // should still land where they were going once the workspace exists. The path
  // itself is a literal — only the query is user-supplied — so this cannot leave
  // the origin, and the mutation re-checks the value before it redirects.
  const registerHref = next ? `/register?next=${encodeURIComponent(next)}` : "/register";

  return (
    <AuthCard
      title="Sign in"
      subtitle="Pick the console back up where you left it."
      footer={
        <>
          New to Hookforge? <Link href={registerHref}>Create a workspace</Link>
        </>
      }
    >
      <LoginForm
        onSubmit={submit}
        pending={isPending}
        errorMessage={errorMessage}
        fieldErrors={fieldErrors}
      />
    </AuthCard>
  );
}
