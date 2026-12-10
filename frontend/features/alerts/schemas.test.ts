import { describe, expect, it } from "vitest";

import {
  ALERT_CHANNELS,
  alertRuleFormSchema,
  toCreateDto,
  toFormValues,
  toUpdateDto,
  type AlertRuleFormValues,
} from "./schemas";

/**
 * The form rules — the ones whose messages a person reads, as opposed to the
 * wire schemas in `lib/api/schemas/alerts.ts`, whose messages nobody ever will.
 */

const VALID: AlertRuleFormValues = {
  channel: "email",
  destination: "ops@example.com",
  endpointId: "",
  failureThreshold: "5",
  windowMinutes: "10",
};

function firstMessage(values: AlertRuleFormValues, field: string): string | undefined {
  const parsed = alertRuleFormSchema.safeParse(values);
  if (parsed.success) return undefined;
  return parsed.error.issues.find((issue) => issue.path[0] === field)?.message;
}

describe("alertRuleFormSchema", () => {
  it("accepts a workspace-wide email rule", () => {
    expect(alertRuleFormSchema.safeParse(VALID).success).toBe(true);
  });

  it("offers only the channel the domain accepts today", () => {
    // The wire takes any 1–32 character string; the domain 422s everything but
    // "email" with `InvalidAlertChannelError`. The curated list is the UI's
    // side of that bargain.
    expect(ALERT_CHANNELS).toEqual(["email"]);
  });

  it("requires a channel", () => {
    expect(firstMessage({ ...VALID, channel: "" }, "channel")).toBe("Choose a channel.");
  });

  it("requires the destination to read as an email address under the email channel", () => {
    for (const destination of ["", "not-an-address", "a@b", "two words@example.com"]) {
      expect(firstMessage({ ...VALID, destination }, "destination")).toBe(
        "Enter the email address alerts should go to.",
      );
    }
  });

  /**
   * The shape rule is conditional on the channel — a future webhook channel
   * carries URL-shaped destinations, and this branch is where that lands.
   */
  it("does not demand an email shape from a non-email channel", () => {
    const parsed = alertRuleFormSchema.safeParse({
      ...VALID,
      channel: "webhook",
      destination: "https://ops.example.com/alerts",
    });
    expect(parsed.success).toBe(true);
  });

  it("bounds the destination at the contract's 320 characters", () => {
    const long = `${"a".repeat(320)}@example.com`;
    expect(firstMessage({ ...VALID, destination: long }, "destination")).toContain("at most 320");
  });

  it("phrases the threshold bounds from the contract's numbers", () => {
    for (const failureThreshold of ["", "0", "100001", "abc", "-5", "1.5"]) {
      expect(firstMessage({ ...VALID, failureThreshold }, "failureThreshold")).toBe(
        "Between 1 and 100,000 failures.",
      );
    }
    expect(alertRuleFormSchema.safeParse({ ...VALID, failureThreshold: "100000" }).success).toBe(
      true,
    );
  });

  it("phrases the window bounds from the contract's numbers", () => {
    for (const windowMinutes of ["", "0", "10081"]) {
      expect(firstMessage({ ...VALID, windowMinutes }, "windowMinutes")).toBe(
        "Between 1 minute and 1 week (10,080).",
      );
    }
    expect(alertRuleFormSchema.safeParse({ ...VALID, windowMinutes: "10080" }).success).toBe(true);
  });
});

describe("toCreateDto", () => {
  it("spells the every-endpoint scope as null, not as an empty string", () => {
    expect(toCreateDto(VALID).endpoint_id).toBeNull();
  });

  it("keeps a chosen scope", () => {
    const id = "6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5";
    expect(toCreateDto({ ...VALID, endpointId: id }).endpoint_id).toBe(id);
  });

  it("parses the integer strings exactly once, here", () => {
    const dto = toCreateDto({ ...VALID, failureThreshold: "50", windowMinutes: "60" });
    expect(dto.failure_threshold).toBe(50);
    expect(dto.window_minutes).toBe(60);
  });
});

describe("toUpdateDto", () => {
  it("carries the four editable fields and nothing else", () => {
    expect(toUpdateDto(VALID)).toEqual({
      channel: "email",
      destination: "ops@example.com",
      failure_threshold: 5,
      window_minutes: 10,
    });
  });

  /**
   * `endpoint_id` on a PATCH is a 422 (`extra="forbid"` server-side) and
   * `is_active` belongs to the row toggle — neither may leak out of a form save.
   */
  it("never carries the scope or the activity flag", () => {
    const dto = toUpdateDto({ ...VALID, endpointId: "6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5" });
    expect("endpoint_id" in dto).toBe(false);
    expect("is_active" in dto).toBe(false);
  });
});

describe("toFormValues", () => {
  it("round-trips a rule into a draft the schema accepts", () => {
    const values = toFormValues({
      id: "d2a91c47-8e63-4b05-9f12-6c3e7a58b104",
      endpointId: null,
      failureThreshold: 5,
      windowMinutes: 10,
      channel: "email",
      destination: "ops@example.com",
      isActive: true,
      createdAt: new Date("2026-07-10T09:00:00.000Z"),
    });

    expect(values.endpointId).toBe("");
    expect(values.failureThreshold).toBe("5");
    expect(alertRuleFormSchema.safeParse(values).success).toBe(true);
  });
});
