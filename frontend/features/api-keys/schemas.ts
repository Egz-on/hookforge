import { z } from "zod";

import { MAX_API_KEY_NAME_LENGTH } from "@/lib/contract-limits";

/**
 * What the create-key form accepts, and the sentences it says when it doesn't.
 *
 * Form-audience Zod, split from `lib/api/schemas/api-keys.ts` by who reads the
 * messages: the wire schemas mirror the contract and their failures are
 * contract errors nobody renders; every message here is copy, shown under an
 * input. The bound is imported rather than retyped so the sentence cannot
 * drift from the rule it describes.
 *
 * There is deliberately no uniqueness rule and no "expiry must be in the
 * future" rule. The backend has neither — two keys named "production" are two
 * rows, and an already-past expiry mints a key that is simply already expired —
 * and a client stricter than its server refuses requests that would have
 * worked.
 */

export { MAX_API_KEY_NAME_LENGTH };

/**
 * What the dialog *holds*: the name field and the bare value of an
 * `<input type="date">` — `""` for "never expires", else `yyyy-mm-dd`. The
 * draft is the schema's subject because the schema's messages sit under the
 * inputs the draft fills.
 */
export interface ApiKeyFormDraft {
  name: string;
  expiresAt: string;
}

/**
 * What the dialog *emits*: the draft, resolved to the wire's vocabulary —
 * an ISO instant or `null` for a key that never expires.
 */
export interface ApiKeyFormValues {
  name: string;
  expiresAt: string | null;
}

const BARE_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const apiKeyCreateFormSchema: z.ZodType<ApiKeyFormDraft> = z.object({
  name: z
    .string()
    .min(1, "Name the key — you will be telling it apart from its neighbours by this.")
    .max(MAX_API_KEY_NAME_LENGTH, `Use at most ${MAX_API_KEY_NAME_LENGTH} characters.`),
  // A date input can only produce "" or a valid date, so this guard exists for
  // the value a test or a paste smuggles past the picker, not for the user.
  expiresAt: z
    .string()
    .refine((value) => value === "" || BARE_DATE.test(value), "That is not a date."),
});

/**
 * The draft's date, pinned to **local midnight** and sent as an instant.
 *
 * The honest reading of "expires on September 1st" from a person picking a
 * date is their own September 1st, and local midnight is the earliest moment
 * that reading allows — pinning to end-of-day would quietly grant up to
 * 24 hours the user never asked for, and reading the bare date as UTC (what
 * `new Date("2026-09-01")` alone does) would shift it a day for everyone west
 * of Greenwich. `T00:00:00` is the same idiom `time-range-picker.tsx` uses for
 * the same reason.
 */
export function toApiKeyFormValues(draft: ApiKeyFormDraft): ApiKeyFormValues {
  return {
    name: draft.name,
    expiresAt:
      draft.expiresAt === "" ? null : new Date(`${draft.expiresAt}T00:00:00`).toISOString(),
  };
}
