import { describe, expect, it } from "vitest";

import { MAX_API_KEY_NAME_LENGTH, apiKeyCreateFormSchema, toApiKeyFormValues } from "./schemas";

/**
 * The form rules — the ones whose messages a person reads — and the one
 * conversion this slice performs on a date.
 */

const VALID = { name: "CI deploy hook", expiresAt: "" };

describe("apiKeyCreateFormSchema", () => {
  it("accepts a name with no expiry — the key never expires", () => {
    expect(apiKeyCreateFormSchema.safeParse(VALID).success).toBe(true);
  });

  it("requires a name", () => {
    const parsed = apiKeyCreateFormSchema.safeParse({ ...VALID, name: "" });
    expect(parsed.success).toBe(false);
    expect(parsed.error!.issues[0]!.message).toContain("Name the key");
  });

  it("refuses a name longer than the contract allows", () => {
    const parsed = apiKeyCreateFormSchema.safeParse({
      ...VALID,
      name: "a".repeat(MAX_API_KEY_NAME_LENGTH + 1),
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error!.issues[0]!.message).toContain(`${MAX_API_KEY_NAME_LENGTH}`);
  });

  it("accepts a name exactly at the limit — the bound is the contract's, verbatim", () => {
    expect(
      apiKeyCreateFormSchema.safeParse({ ...VALID, name: "a".repeat(MAX_API_KEY_NAME_LENGTH) })
        .success,
    ).toBe(true);
  });

  it("accepts a bare date and refuses anything else in the expiry field", () => {
    expect(apiKeyCreateFormSchema.safeParse({ ...VALID, expiresAt: "2026-09-01" }).success).toBe(
      true,
    );
    // A date input cannot produce this; a test or a paste can, and the schema
    // is the last line before the wire.
    expect(apiKeyCreateFormSchema.safeParse({ ...VALID, expiresAt: "tomorrow" }).success).toBe(
      false,
    );
  });
});

describe("toApiKeyFormValues", () => {
  it("turns an empty expiry into null — never-expires is an absence, not a date", () => {
    expect(toApiKeyFormValues(VALID)).toEqual({ name: VALID.name, expiresAt: null });
  });

  /**
   * The pin is to *local* midnight. Computed with the same expression the
   * implementation uses so the assertion holds in every timezone the CI matrix
   * runs in — what is being pinned is the local-not-UTC choice, not an offset.
   */
  it("pins a chosen date to local midnight as an ISO instant", () => {
    const values = toApiKeyFormValues({ name: "n", expiresAt: "2026-09-01" });

    expect(values.expiresAt).toBe(new Date("2026-09-01T00:00:00").toISOString());
  });
});
