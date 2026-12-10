"use client";

import Link from "next/link";

import { useRegister } from "../hooks/use-register";

import { AuthCard } from "./auth-card";
import { RegisterForm } from "./register-form";

export interface RegisterScreenProps {
  /** The `?next=` the gate bounced the visitor off. Validated by the mutation. */
  next?: string | null;
}

export function RegisterScreen({ next = null }: RegisterScreenProps) {
  const { submit, isPending, errorMessage, fieldErrors } = useRegister({ next });

  // Carried for the same reason as on the login screen: a destination survives
  // the detour through the other form. The path is a literal, so only the query
  // comes from the visitor, and the mutation re-checks it before redirecting.
  const loginHref = next ? `/login?next=${encodeURIComponent(next)}` : "/login";

  return (
    <AuthCard
      title="Create a workspace"
      subtitle="One workspace holds your endpoints, deliveries and keys."
      footer={
        <>
          Already have an account? <Link href={loginHref}>Sign in</Link>
        </>
      }
    >
      <RegisterForm
        onSubmit={submit}
        pending={isPending}
        errorMessage={errorMessage}
        fieldErrors={fieldErrors}
      />
    </AuthCard>
  );
}
