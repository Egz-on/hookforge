import type { z } from "zod";

/**
 * `ZodError` → the `Record<string, string>` a form renders.
 *
 * The same shape `AppError.fields` uses, and for the same reason: a form should
 * not care whether a message came from Zod in this tab or from the backend a
 * round-trip later. First message per field wins, matching `fieldsFromLocList`
 * in `lib/api/errors.ts` — a value failing two rules reports the one checked
 * first rather than whichever issue happened to be emitted last.
 *
 * It lives in `lib/utils` rather than beside one feature's schemas because two
 * features now have forms, and the dependency rule stops one slice reaching into
 * another's. Duplicating nine lines would have been the alternative, and the two
 * copies would have disagreed about "first message wins" within a phase.
 */
export function fieldErrorsFrom(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};

  for (const issue of error.issues) {
    // The path is relative to the form object, so the first *string* segment is
    // the control the user is looking at. (Numbers are array indices, and
    // skipping them keeps a per-item message on the field that owns the list.)
    const field = issue.path.find((segment): segment is string => typeof segment === "string");
    if (field === undefined || field in fields) continue;

    fields[field] = issue.message;
  }

  return fields;
}
