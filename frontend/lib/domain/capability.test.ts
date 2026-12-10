import { describe, expect, it } from "vitest";

import {
  ASSIGNABLE_ROLES,
  NO_CAPABILITIES,
  WORKSPACE_ROLES,
  roleFromString,
  roleToCapabilities,
  type Capability,
  type WorkspaceRole,
} from "./capability";

const ALL_CAPABILITIES: readonly Capability[] = [
  "members.read",
  "members.manage",
  "invitations.manage",
  "audit.read",
  "apikeys.read",
  "apikeys.manage",
  "endpoints.manage",
  "events.send",
  "deliveries.replay",
];

describe("roleToCapabilities", () => {
  /**
   * The full matrix, table-driven — this is the permission surface of the
   * console in one place, which is the point of the capability indirection.
   * A row changing here should be a deliberate decision, never a surprise.
   */
  const MATRIX: ReadonlyArray<[WorkspaceRole, Capability, boolean]> = WORKSPACE_ROLES.flatMap(
    (role) => {
      const admin = role === "owner" || role === "admin";
      return ALL_CAPABILITIES.map((capability): [WorkspaceRole, Capability, boolean] => [
        role,
        capability,
        admin ||
          capability === "apikeys.read" ||
          (role === "member" &&
            (capability === "events.send" || capability === "deliveries.replay")),
      ]);
    },
  );

  it.each(MATRIX)("%s → %s: %s", (role, capability, granted) => {
    expect(roleToCapabilities(role).has(capability)).toBe(granted);
  });

  it("gives owner and admin the identical set — owner-ness is a row fact, not a capability", () => {
    expect(roleToCapabilities("owner")).toBe(roleToCapabilities("admin"));
  });

  it("denies a member every management capability", () => {
    const capabilities = roleToCapabilities("member");
    expect(capabilities.has("members.manage")).toBe(false);
    expect(capabilities.has("invitations.manage")).toBe(false);
    expect(capabilities.has("audit.read")).toBe(false);
    expect(capabilities.has("apikeys.manage")).toBe(false);
  });

  it("returns stable identities, so a consumer's dependency array does not churn", () => {
    for (const role of WORKSPACE_ROLES) {
      expect(roleToCapabilities(role)).toBe(roleToCapabilities(role));
    }
  });
});

describe("roleFromString", () => {
  it.each(WORKSPACE_ROLES)("passes %s through", (role) => {
    expect(roleFromString(role)).toBe(role);
  });

  /**
   * Least privilege for the unknown: the `/me` contract keeps `role` a plain
   * string so a new backend role cannot break a deployed client, and the only
   * safe reading of a word this build does not know is the weakest one.
   */
  it.each(["billing-admin", "OWNER", "", "superuser"])("floors %j to viewer", (value) => {
    expect(roleFromString(value)).toBe("viewer");
  });
});

describe("role catalogues", () => {
  it("offers every role but owner for assignment — the backend 409s an owner grant", () => {
    expect(ASSIGNABLE_ROLES).not.toContain("owner");
    expect([...ASSIGNABLE_ROLES, "owner"].sort()).toEqual([...WORKSPACE_ROLES].sort());
  });

  it("exposes an empty capability set with a stable identity", () => {
    expect(NO_CAPABILITIES.size).toBe(0);
  });
});
