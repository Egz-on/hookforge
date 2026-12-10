"use client";

import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

import { fieldErrorsFrom, loginSchema, type LoginValues } from "../schemas";

import { AuthFormBanner } from "./auth-card";

export interface LoginFormProps {
  onSubmit(values: LoginValues): void;
  pending?: boolean;
  /** Rendered in the `role="alert"` banner — "Invalid email or password.". */
  errorMessage?: string | null;
  /** Server-side field messages, merged with the client-side Zod ones. */
  fieldErrors?: Record<string, string>;
}

const EMPTY: LoginValues = { email: "", password: "" };

/** Submit order, so a failed submit lands focus on the *first* broken field. */
const FIELDS = ["email", "password"] as const;

/**
 * Re-validation is deliberately one-directional: a message already on screen
 * disappears the moment its field becomes valid, but a field that has not failed
 * yet stays silent until submit. Validating everything on every keystroke tells
 * someone their email is invalid while they are still typing the domain.
 */
function revalidate(shown: Record<string, string>, values: LoginValues): Record<string, string> {
  if (Object.keys(shown).length === 0) return shown;

  const result = loginSchema.safeParse(values);
  const current = result.success ? {} : fieldErrorsFrom(result.error);

  const kept: Record<string, string> = {};
  for (const field of Object.keys(shown)) {
    const message = current[field];
    if (message) kept[field] = message;
  }
  return kept;
}

export function LoginForm({
  onSubmit,
  pending = false,
  errorMessage = null,
  fieldErrors,
}: LoginFormProps) {
  const [values, setValues] = useState<LoginValues>(EMPTY);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  /**
   * What was last handed to `onSubmit`. A server field error is shown only while
   * the field still holds the value that earned it: "That email is already
   * registered" must not survive the user retyping the email, or the fix looks
   * rejected before it was ever sent. Comparing values rather than tracking
   * "edited since submit" also survives the round trip — the answer arrives
   * after the flag would have been cleared.
   */
  const [submitted, setSubmitted] = useState<LoginValues | null>(null);

  function update(field: keyof LoginValues, value: string) {
    const next = { ...values, [field]: value };
    setValues(next);
    setClientErrors((shown) => revalidate(shown, next));
  }

  function errorFor(field: keyof LoginValues): string | undefined {
    if (clientErrors[field]) return clientErrors[field];
    return submitted?.[field] === values[field] ? fieldErrors?.[field] : undefined;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const result = loginSchema.safeParse(values);
    if (!result.success) {
      const errors = fieldErrorsFrom(result.error);
      setClientErrors(errors);

      // A submit that appears to do nothing is the keyboard user's version of a
      // crash. The controls carry `name`, so the form's own element collection
      // finds the first offender without a ref per input.
      const first = FIELDS.find((field) => errors[field]);
      const control = first ? event.currentTarget.elements.namedItem(first) : null;
      if (control instanceof HTMLElement) control.focus();
      return;
    }

    setClientErrors({});
    setSubmitted(result.data);
    onSubmit(result.data);
  }

  return (
    <form
      // Ours are the only messages: the native bubbles would fire first on
      // `required`/`type=email` and pre-empt the Zod copy the field is wired to
      // announce. The attributes stay on the controls for the semantics.
      noValidate
      onSubmit={handleSubmit}
      className="flex flex-col gap-5"
    >
      <AuthFormBanner message={errorMessage} />

      <Field label="Email" required error={errorFor("email")}>
        {(control) => (
          <Input
            {...control}
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            required
            value={values.email}
            onChange={(event) => update("email", event.target.value)}
          />
        )}
      </Field>

      <Field label="Password" required error={errorFor("password")}>
        {(control) => (
          <Input
            {...control}
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={values.password}
            onChange={(event) => update("password", event.target.value)}
          />
        )}
      </Field>

      {/* Disabled only while the request is in flight. A submit button greyed out
          by validation state gives the user nothing to press and no explanation
          — pressing it is how they ask for the messages. */}
      <Button type="submit" size="lg" loading={pending} className="mt-1 w-full">
        Sign in
      </Button>
    </form>
  );
}
