"use client";

import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils/cn";

import {
  MIN_PASSWORD_LENGTH,
  fieldErrorsFrom,
  passwordStrength,
  registerSchema,
  type RegisterValues,
} from "../schemas";

import { AuthFormBanner } from "./auth-card";

export interface RegisterFormProps {
  onSubmit(values: RegisterValues): void;
  pending?: boolean;
  /**
   * Rendered in the `role="alert"` banner: whatever `normalizeError` could not
   * pin to a field. The duplicate-email 409 is *not* one of those — `errors.ts`
   * maps `UserAlreadyExistsError` onto `email`, so it arrives in `fieldErrors`
   * and is shown against the input the user has to change. What is left here is
   * the form-level rest: a network drop, a 5xx, and the register-specific case
   * where the account was created and the chained login was refused.
   */
  errorMessage?: string | null;
  /** Server-side field messages, merged with the client-side Zod ones. */
  fieldErrors?: Record<string, string>;
}

const EMPTY: RegisterValues = { email: "", password: "", workspaceName: "" };

/** Submit order, so a failed submit lands focus on the *first* broken field. */
const FIELDS = ["email", "password", "workspaceName"] as const;

type Strength = 0 | 1 | 2 | 3;

/**
 * Three segments for four scores, because score 0 is "shorter than the minimum"
 * — the one state the field also blocks on — and an empty track is what that
 * looks like. Above it, each point lights one more segment.
 */
const SEGMENTS = [0, 1, 2] as const;

/**
 * The ramp is the console's own status colours rather than a palette invented
 * here: an operator already reads red → amber → blue → green as "worse to
 * better" on every delivery in the app.
 */
const STRENGTH_FILL: Record<Strength, string> = {
  0: "bg-failed",
  1: "bg-retrying",
  2: "bg-pending",
  3: "bg-success",
};

/**
 * The `-text` half of each status pair: the word sits on the panel as prose,
 * which is a different contrast problem from the bar it labels (see the token
 * comments in `globals.css`).
 */
const STRENGTH_TEXT: Record<Strength, string> = {
  0: "text-failed-text",
  1: "text-retrying-text",
  2: "text-pending-text",
  3: "text-success-text",
};

/**
 * Re-validation is deliberately one-directional: a message already on screen
 * disappears the moment its field becomes valid, but a field that has not failed
 * yet stays silent until submit. Validating everything on every keystroke tells
 * someone their password is too short while they are still typing it.
 */
function revalidate(shown: Record<string, string>, values: RegisterValues): Record<string, string> {
  if (Object.keys(shown).length === 0) return shown;

  const result = registerSchema.safeParse(values);
  const current = result.success ? {} : fieldErrorsFrom(result.error);

  const kept: Record<string, string> = {};
  for (const field of Object.keys(shown)) {
    const message = current[field];
    if (message) kept[field] = message;
  }
  return kept;
}

export function RegisterForm({
  onSubmit,
  pending = false,
  errorMessage = null,
  fieldErrors,
}: RegisterFormProps) {
  const [values, setValues] = useState<RegisterValues>(EMPTY);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  /**
   * What was last handed to `onSubmit`. A server field error is shown only while
   * the field still holds the value that earned it: "That email is already
   * registered" must not survive the user retyping the email, or the fix looks
   * rejected before it was ever sent. Comparing values rather than tracking
   * "edited since submit" also survives the round trip — the answer arrives
   * after the flag would have been cleared.
   */
  const [submitted, setSubmitted] = useState<RegisterValues | null>(null);

  const strength = passwordStrength(values.password);
  // An annotation rather than a cast: `passwordStrength` promises 0–3, and if it
  // ever widens to `number` the two maps below stop being total — better that
  // `tsc` says so here than that a bar renders unstyled.
  const score: Strength = strength.score;

  function update(field: keyof RegisterValues, value: string) {
    const next = { ...values, [field]: value };
    setValues(next);
    setClientErrors((shown) => revalidate(shown, next));
  }

  function errorFor(field: keyof RegisterValues): string | undefined {
    if (clientErrors[field]) return clientErrors[field];
    return submitted?.[field] === values[field] ? fieldErrors?.[field] : undefined;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const result = registerSchema.safeParse(values);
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

      <Field
        label="Password"
        required
        error={errorFor("password")}
        /* The hint rides in `help`, not `warning`: it is described by the field
           and announced when it changes, but it is advice, not a verdict — a
           weak-but-legal password still submits, and `warning` would colour it
           amber as though something were wrong. */
        help={
          <span className="flex flex-col gap-1.5">
            <span aria-hidden="true" className="flex gap-1">
              {SEGMENTS.map((segment) => (
                <span
                  key={segment}
                  className={cn(
                    "h-[3px] flex-1 rounded-full transition-colors duration-150",
                    segment < score ? STRENGTH_FILL[score] : "bg-hairline",
                  )}
                />
              ))}
            </span>

            {/* Mounted from the first render even while it has nothing to say,
                for the reason `Field`'s own region is: a live region that
                appears together with its first message is routinely missed.
                Polite, and the text only changes when the score crosses a
                bucket — so it speaks three times at most, not once per key. */}
            <span aria-live="polite">
              {values.password ? (
                <>
                  Password strength:{" "}
                  <span className={cn("font-medium", STRENGTH_TEXT[score])}>{strength.label}</span>
                </>
              ) : (
                `At least ${MIN_PASSWORD_LENGTH} characters.`
              )}
            </span>
          </span>
        }
      >
        {(control) => (
          <Input
            {...control}
            name="password"
            type="password"
            autoComplete="new-password"
            required
            value={values.password}
            onChange={(event) => update("password", event.target.value)}
          />
        )}
      </Field>

      <Field
        label="Workspace name"
        required
        error={errorFor("workspaceName")}
        help="Everything you send lives in a workspace. You can rename it later."
      >
        {(control) => (
          <Input
            {...control}
            name="workspaceName"
            // `organization` is the autofill token browsers already hold for a
            // company name, which is what a first workspace is almost always
            // called — `off` would be a worse guess than the browser's.
            autoComplete="organization"
            placeholder="Acme Payments"
            required
            value={values.workspaceName}
            onChange={(event) => update("workspaceName", event.target.value)}
          />
        )}
      </Field>

      {/* Disabled only while the request is in flight. A submit button greyed out
          by validation state gives the user nothing to press and no explanation
          — pressing it is how they ask for the messages. */}
      <Button type="submit" size="lg" loading={pending} className="mt-1 w-full">
        Create workspace
      </Button>
    </form>
  );
}
