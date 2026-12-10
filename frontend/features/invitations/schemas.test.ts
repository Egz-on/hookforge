import { describe, expect, it } from "vitest";

import { MAX_INVITE_EMAIL_LENGTH } from "@/lib/contract-limits";
import { ASSIGNABLE_ROLES } from "@/lib/domain/capability";

import { inviteFormSchema } from "./schemas";

/**
 * The form rules — the ones whose messages a person reads, as opposed to the
 * wire schemas in `lib/api/schemas`, whose messages nobody ever will.
 */

const VALID = { email: "dana@example.com", role: "member" };

describe("inviteFormSchema", () => {
  it("accepts a plain address and an assignable role", () => {
    expect(inviteFormSchema.safeParse(VALID).success).toBe(true);
  });

  it.each([...ASSIGNABLE_ROLES])("accepts the %s role", (role) => {
    expect(inviteFormSchema.safeParse({ ...VALID, role }).success).toBe(true);
  });

  it.each(["", "not-an-address", "half@", "@half.example"])(
    "refuses %j with the address copy",
    (email) => {
      const parsed = inviteFormSchema.safeParse({ ...VALID, email });
      expect(parsed.success).toBe(false);
      expect(parsed.error!.issues[0]!.message).toBe("Enter the email address to invite.");
    },
  );

  it("refuses an address past the contract's 320-character ceiling", () => {
    const email = `${"a".repeat(MAX_INVITE_EMAIL_LENGTH)}@example.com`;
    const parsed = inviteFormSchema.safeParse({ ...VALID, email });
    expect(parsed.success).toBe(false);
    expect(parsed.error!.issues[0]!.message).toContain(`${MAX_INVITE_EMAIL_LENGTH}`);
  });

  /**
   * The single-owner model, enforced by the *type*: the backend answers 409 to
   * any attempt to grant `owner`, so the form refuses to spell it — the same
   * rule that keeps the word off `RoleSelect`'s menu.
   */
  it.each(["owner", "superuser", ""])("refuses %j as a role", (role) => {
    expect(inviteFormSchema.safeParse({ ...VALID, role }).success).toBe(false);
  });
});
