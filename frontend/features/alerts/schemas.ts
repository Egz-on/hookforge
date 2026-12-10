import { z } from "zod";

import {
  MAX_CHANNEL_LENGTH,
  MAX_DESTINATION_LENGTH,
  MAX_FAILURE_THRESHOLD,
  MAX_WINDOW_MINUTES,
  MIN_FAILURE_THRESHOLD,
  MIN_WINDOW_MINUTES,
} from "@/lib/contract-limits";
import type { AlertRule } from "@/lib/domain/types";
import { formatCount } from "@/lib/utils/format";

/**
 * What the alert-rule form accepts, and the sentences it says when it doesn't.
 *
 * Same split as `features/endpoints/schemas.ts`: `lib/api/schemas/alerts.ts`
 * mirrors the *wire* and its messages are never read by a human; these mirror
 * the *form*, so every message here is copy shown under an input. The numeric
 * bounds are imported from `lib/contract-limits` rather than retyped, so the
 * copy below cannot drift from the rule it describes — and the server still
 * re-checks everything, with its 422s landing back on these same fields through
 * `lib/api/errors.ts`.
 *
 * The values are **strings**, threshold and window included. A text input holds
 * a string, and a form that parsed eagerly would have to decide what half-typed
 * `"1e"` means on every keystroke; parsing happens exactly once, in the
 * `to*Dto` functions below, after the schema has said the string is an integer.
 */

/**
 * The curated channel list the form's `<select>` offers.
 *
 * The wire accepts any 1–32 character string (`AlertRuleCreate.channel` is a
 * free string, deliberately — see `lib/api/schemas/alerts.ts`), and the
 * *domain* currently rejects everything except `"email"` with
 * `InvalidAlertChannelError`, which `fieldErrorsOf` lands on this field. So the
 * select is the honest UI for the situation: it offers only what the backend
 * will accept today, and the day the domain learns `"slack"` this array grows
 * by one entry with no schema change anywhere.
 */
export const ALERT_CHANNELS = ["email"] as const;

export interface AlertRuleFormValues {
  channel: string;
  destination: string;
  /** `""` means "every endpoint" — the create-time default, spelled `null` on the wire. */
  endpointId: string;
  failureThreshold: string;
  windowMinutes: string;
}

/**
 * The same shape the mock backend's domain layer checks — one `@`, something on
 * either side, a dot in the host. Deliberately loose: RFC 5321 is not a regex,
 * and a client stricter than the server refuses addresses that would have
 * worked. The server's `InvalidAlertDestinationError` keeps the last word.
 */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const DESTINATION_COPY = "Enter the email address alerts should go to.";

/** The bounds phrased from the numbers they bound, so neither can move alone. */
const THRESHOLD_COPY = `Between ${formatCount(MIN_FAILURE_THRESHOLD)} and ${formatCount(
  MAX_FAILURE_THRESHOLD,
)} failures.`;

const WINDOW_COPY = `Between ${formatCount(MIN_WINDOW_MINUTES)} minute and 1 week (${formatCount(
  MAX_WINDOW_MINUTES,
)}).`;

const INTEGER_STRING = /^\d+$/;

/**
 * An integer, held as text. One message covers empty, non-numeric and
 * out-of-range alike: the bounds sentence already tells the user what a legal
 * value looks like, and three variants of it would be three strings to keep in
 * step for no extra information.
 */
function boundedIntegerField(min: number, max: number, message: string) {
  return z.string().superRefine((value, context) => {
    if (!INTEGER_STRING.test(value)) {
      context.addIssue({ code: "custom", message });
      return;
    }
    const parsed = Number(value);
    if (parsed < min || parsed > max) {
      context.addIssue({ code: "custom", message });
    }
  });
}

/**
 * The email-shape rule lives in a `superRefine` over the whole object because
 * it is a *cross-field* rule: the destination's shape depends on the channel.
 * Today every channel is email so the branch looks redundant — but encoding
 * "email-shaped because the channel says email" is what keeps this schema
 * correct on the day a webhook channel arrives with URL-shaped destinations.
 *
 * Zod only runs the refinement once the field-level checks pass, so an empty
 * destination reports the `min(1)` copy and never two messages at once.
 */
export const alertRuleFormSchema: z.ZodType<AlertRuleFormValues> = z
  .object({
    channel: z
      .string()
      .min(1, "Choose a channel.")
      .max(MAX_CHANNEL_LENGTH, `Use at most ${MAX_CHANNEL_LENGTH} characters.`),
    destination: z
      .string()
      .min(1, DESTINATION_COPY)
      .max(MAX_DESTINATION_LENGTH, `Use at most ${MAX_DESTINATION_LENGTH} characters.`),
    endpointId: z.string(),
    failureThreshold: boundedIntegerField(
      MIN_FAILURE_THRESHOLD,
      MAX_FAILURE_THRESHOLD,
      THRESHOLD_COPY,
    ),
    windowMinutes: boundedIntegerField(MIN_WINDOW_MINUTES, MAX_WINDOW_MINUTES, WINDOW_COPY),
  })
  .superRefine((values, context) => {
    if (values.channel !== "email") return;
    if (!EMAIL_SHAPE.test(values.destination)) {
      context.addIssue({ code: "custom", path: ["destination"], message: DESTINATION_COPY });
    }
  });

/**
 * The wire shapes, declared structurally rather than imported from
 * `@/lib/api/dto`.
 *
 * Not an oversight: this file is slice-shared, and the dependency rule stops
 * everything outside a slice's `hooks/` directory from reaching `lib/api` — a
 * form schema that could import the fetcher's types is one step
 * from importing the fetcher. The shapes are checked against the real contract
 * anyway, at the one place they cross it: the mutation hooks pass these to
 * `createAlertRule`/`updateAlertRule`, whose parameters *are* the generated
 * DTOs, so a drifted key here is a type error there.
 */
export interface AlertRuleCreateBody {
  channel: string;
  destination: string;
  endpoint_id: string | null;
  failure_threshold: number;
  window_minutes: number;
}

/**
 * PATCH-shaped: only the keys a caller sets travel. `endpoint_id` is not even a
 * member — the contract makes scope create-only (`extra="forbid"` server-side
 * turns sending it into a 422), so its absence here is the type system saying
 * what the form's disabled scope select says visually.
 */
export interface AlertRuleUpdateBody {
  channel?: string;
  destination?: string;
  failure_threshold?: number;
  window_minutes?: number;
  is_active?: boolean;
}

/** Parse-on-submit: the schema has already said these strings are integers. */
export function toCreateDto(values: AlertRuleFormValues): AlertRuleCreateBody {
  return {
    channel: values.channel,
    destination: values.destination,
    // `""` is the form's spelling of "every endpoint"; `null` is the wire's.
    endpoint_id: values.endpointId === "" ? null : values.endpointId,
    failure_threshold: Number(values.failureThreshold),
    window_minutes: Number(values.windowMinutes),
  };
}

/**
 * Everything the edit form owns — never `is_active` (that is the row toggle's
 * field, and a save that silently re-activated a paused rule would be the form
 * deciding something nobody asked it), and never the scope.
 */
export function toUpdateDto(values: AlertRuleFormValues): AlertRuleUpdateBody {
  return {
    channel: values.channel,
    destination: values.destination,
    failure_threshold: Number(values.failureThreshold),
    window_minutes: Number(values.windowMinutes),
  };
}

/** A rule back into draft form, for seeding the edit dialog. */
export function toFormValues(rule: AlertRule): AlertRuleFormValues {
  return {
    channel: rule.channel,
    destination: rule.destination,
    endpointId: rule.endpointId ?? "",
    failureThreshold: String(rule.failureThreshold),
    windowMinutes: String(rule.windowMinutes),
  };
}
