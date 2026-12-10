import { z } from "zod";

/**
 * What the auth forms accept, and the sentences they say when they don't.
 *
 * These live beside the feature rather than in `lib/api/schemas/auth.ts`, and the
 * split is by audience, not by convenience: the schemas in `lib/api` mirror the
 * *wire* so a contract drift fails at the adapter, and their messages are never
 * read by a human. These mirror the *form* — every message here is copy, shown
 * under an input, in the app's voice.
 *
 * The bounds duplicate `RegisterRequest` in `openapi.json` (password 8–128,
 * workspace_name 1–255) on purpose. Client-side validation is a latency
 * optimisation, never the authority: the backend re-checks all of it, and when it
 * disagrees its `WeakPasswordError` still lands on the password field through
 * `FIELD_BY_CODE` in `lib/api/errors.ts`. The duplication buys the user an answer
 * without a round-trip; the cost is that a backend rule change has to be copied
 * here, which is why the numbers are named constants and not inline literals.
 */

/** The contract's bounds, quoted once so the copy below cannot drift from the rule. */
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;
export const MAX_WORKSPACE_NAME_LENGTH = 255;

export interface LoginValues {
  email: string;
  password: string;
}

export interface RegisterValues extends LoginValues {
  workspaceName: string;
}

/**
 * Deliberately not `.trim()`ed. A schema that returns a value different from the
 * one it validated is a trap for a form that submits its own state rather than
 * the parse result — the field would pass validation and the API would still see
 * the trailing space. Normalising input is the form's job, in one visible place.
 */
const emailField = z.email("Enter a valid email address.");

/**
 * No length rule on login's password, only presence. The minimum is a
 * *registration* rule, and applying it here would tell somebody whose account
 * predates the rule that their own password is invalid — an error they cannot
 * act on, in place of the "invalid email or password" they should have got.
 */
export const loginSchema: z.ZodType<LoginValues> = z.object({
  email: emailField,
  password: z.string().min(1, "Enter your password."),
});

export const registerSchema: z.ZodType<RegisterValues> = z.object({
  email: emailField,
  password: z
    .string()
    .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters.`)
    .max(MAX_PASSWORD_LENGTH, `Use at most ${MAX_PASSWORD_LENGTH} characters.`),
  workspaceName: z
    .string()
    .min(1, "Name your workspace.")
    .max(MAX_WORKSPACE_NAME_LENGTH, `Use at most ${MAX_WORKSPACE_NAME_LENGTH} characters.`),
});

/**
 * Re-exported rather than declared, because the endpoint forms need the same
 * helper and the dependency rule stops one slice reaching into another's. It
 * moved to `lib/utils/field-errors.ts`; the path the auth forms already import
 * is kept so the move is invisible to them.
 */
export { fieldErrorsFrom } from "@/lib/utils/field-errors";

export interface PasswordStrength {
  readonly score: 0 | 1 | 2 | 3;
  readonly label: string;
}

const STRENGTH_LABELS = ["Weak", "Fair", "Good", "Strong"] as const;

/** Where length starts to count for more than the contract's minimum. */
const LONG_PASSWORD_LENGTH = 12;

/**
 * Where length is the whole answer. A 16-character passphrase out-guesses any
 * 10-character string a human will actually invent, so demanding punctuation of
 * it as well would be the meter arguing with arithmetic.
 */
const PASSPHRASE_LENGTH = 16;

/**
 * A hint, never a gate.
 *
 * Length dominates deliberately, because it is what actually costs an attacker
 * anything: a 16-character passphrase survives far more guessing than "P@ss1!",
 * and a meter that rewards punctuation over length teaches the opposite. Score 0
 * is exactly "shorter than the contract's minimum" — the one state the form also
 * blocks on — so the hint and the field error can never disagree.
 *
 * No entropy library: this is a nudge under an input, and shipping a dictionary
 * to every visitor to render four words would be the most expensive text on the
 * page.
 */
export function passwordStrength(password: string): PasswordStrength {
  if (password.length < MIN_PASSWORD_LENGTH) return strength(0);
  if (password.length >= PASSPHRASE_LENGTH) return strength(3);

  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((pattern) =>
    pattern.test(password),
  ).length;

  const long = password.length >= LONG_PASSWORD_LENGTH;
  const varied = variety >= 3;

  if (long && varied) return strength(3);
  if (long || varied) return strength(2);
  return strength(1);
}

function strength(score: 0 | 1 | 2 | 3): PasswordStrength {
  return { score, label: STRENGTH_LABELS[score] };
}
