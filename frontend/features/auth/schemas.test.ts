import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  MAX_PASSWORD_LENGTH,
  MAX_WORKSPACE_NAME_LENGTH,
  MIN_PASSWORD_LENGTH,
  fieldErrorsFrom,
  loginSchema,
  passwordStrength,
  registerSchema,
} from "./schemas";

function errorFor(schema: z.ZodType<unknown>, value: unknown): z.ZodError {
  const result = schema.safeParse(value);
  if (result.success) throw new Error("expected the value to be rejected");
  return result.error;
}

describe("loginSchema", () => {
  it("accepts a filled-in form", () => {
    expect(loginSchema.safeParse({ email: "ada@example.com", password: "hunter2" }).success).toBe(
      true,
    );
  });

  it("names both fields when both are empty", () => {
    const fields = fieldErrorsFrom(errorFor(loginSchema, { email: "", password: "" }));

    expect(Object.keys(fields).sort()).toEqual(["email", "password"]);
  });

  it("does not impose the registration length rule on an existing password", () => {
    // A password minted before the rule existed must still get "invalid email or
    // password" from the backend, not a client-side complaint about its length.
    expect(loginSchema.safeParse({ email: "ada@example.com", password: "old" }).success).toBe(true);
  });
});

describe("registerSchema", () => {
  it("accepts a filled-in form", () => {
    const values = {
      email: "ada@example.com",
      password: "correct-horse",
      workspaceName: "Acme",
    };

    expect(registerSchema.safeParse(values).success).toBe(true);
  });

  it("mirrors the contract's bounds", () => {
    const base = { email: "ada@example.com", workspaceName: "Acme" };

    expect(
      registerSchema.safeParse({ ...base, password: "a".repeat(MIN_PASSWORD_LENGTH) }).success,
    ).toBe(true);
    expect(
      registerSchema.safeParse({ ...base, password: "a".repeat(MIN_PASSWORD_LENGTH - 1) }).success,
    ).toBe(false);
    expect(
      registerSchema.safeParse({ ...base, password: "a".repeat(MAX_PASSWORD_LENGTH) }).success,
    ).toBe(true);
    expect(
      registerSchema.safeParse({ ...base, password: "a".repeat(MAX_PASSWORD_LENGTH + 1) }).success,
    ).toBe(false);

    const password = "correct-horse";
    expect(
      registerSchema.safeParse({
        ...base,
        password,
        workspaceName: "w".repeat(MAX_WORKSPACE_NAME_LENGTH),
      }).success,
    ).toBe(true);
    expect(
      registerSchema.safeParse({
        ...base,
        password,
        workspaceName: "w".repeat(MAX_WORKSPACE_NAME_LENGTH + 1),
      }).success,
    ).toBe(false);
  });

  it("reports the workspace name as its own field", () => {
    const fields = fieldErrorsFrom(
      errorFor(registerSchema, {
        email: "ada@example.com",
        password: "correct-horse",
        workspaceName: "",
      }),
    );

    expect(fields).toEqual({ workspaceName: "Name your workspace." });
  });
});

describe("fieldErrorsFrom", () => {
  it("keeps the first message for a field that breaks two rules", () => {
    const schema = z.object({
      password: z.string().min(8, "Too short.").regex(/\d/, "Needs a digit."),
    });

    expect(fieldErrorsFrom(errorFor(schema, { password: "abc" }))).toEqual({
      password: "Too short.",
    });
  });

  it("uses the outermost named segment of a nested path", () => {
    // No nested field exists today; the rule is asserted so a future one lands on
    // a control the form has actually rendered rather than on a leaf it has not.
    const schema = z.object({ contact: z.object({ email: z.email("Bad address.") }) });

    expect(fieldErrorsFrom(errorFor(schema, { contact: { email: "nope" } }))).toEqual({
      contact: "Bad address.",
    });
  });

  it("yields an empty map for an error with no issues", () => {
    expect(fieldErrorsFrom(new z.ZodError([]))).toEqual({});
  });
});

describe("passwordStrength", () => {
  it("scores anything below the contract's minimum as weak", () => {
    // The one score that agrees with a blocking field error, so the meter can
    // never say "Good" about a password the form is about to reject.
    expect(passwordStrength("")).toEqual({ score: 0, label: "Weak" });
    expect(passwordStrength("Aa1!Aa1")).toMatchObject({ score: 0 });
  });

  it("rewards length over punctuation", () => {
    const short = passwordStrength("Aa1!Aa1!");
    const long = passwordStrength("correct horse battery staple");

    expect(short.score).toBeLessThan(long.score);
  });

  it("climbs on length or variety, and tops out on either alone at passphrase length", () => {
    expect(passwordStrength("password")).toMatchObject({ score: 1, label: "Fair" });
    expect(passwordStrength("correct-horse")).toMatchObject({ score: 2, label: "Good" });
    expect(passwordStrength("Correct-Horse-9")).toMatchObject({ score: 3, label: "Strong" });
    expect(passwordStrength("correct horse battery")).toMatchObject({ score: 3, label: "Strong" });
  });
});
