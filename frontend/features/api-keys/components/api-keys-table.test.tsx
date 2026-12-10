import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { ApiKeySummary } from "@/lib/domain/types";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { ApiKeysTable } from "./api-keys-table";

/**
 * The table's contract: every column state, the `canManage` gate, and the
 * structural fact that no secret can appear — `ApiKeySummary` has no field
 * for one, so the assertion here is about the *columns*, not a leak hunt.
 */

const LIVE: ApiKeySummary = {
  id: "5e9d3b72-1f48-4c06-a8d3-92b6e04f7c15",
  name: "CI deploy hook",
  isActive: true,
  createdAt: new Date("2026-06-20T09:15:00Z"),
  lastUsedAt: new Date("2026-07-30T22:10:00Z"),
  expiresAt: null,
};

const REVOKED: ApiKeySummary = {
  id: "b7c40e29-6a51-4d38-9f07-3c8a1d5e6b42",
  name: "Legacy importer",
  isActive: false,
  createdAt: new Date("2026-03-11T14:00:00Z"),
  lastUsedAt: new Date("2026-05-02T08:30:00Z"),
  expiresAt: new Date("2026-06-01T00:00:00Z"),
};

const UNUSED: ApiKeySummary = {
  id: "0f8a1c5d-3e72-4b96-8d04-6a2e9c7b5f31",
  name: "Staging smoke tests",
  isActive: true,
  createdAt: new Date("2026-07-28T11:00:00Z"),
  lastUsedAt: null,
  expiresAt: null,
};

const ROWS = [LIVE, REVOKED, UNUSED] as const;

function renderTable(overrides: Partial<Parameters<typeof ApiKeysTable>[0]> = {}) {
  const onRevoke = vi.fn();
  const view = render(<ApiKeysTable apiKeys={ROWS} canManage onRevoke={onRevoke} {...overrides} />);
  return { ...view, onRevoke };
}

describe("ApiKeysTable", () => {
  it("names every key and tells its state in words, not only colour", () => {
    renderTable();

    // Rows rather than bare text: the live rows repeat their name inside the
    // Revoke button's hidden suffix, so the row is the unambiguous subject.
    expect(screen.getByRole("row", { name: /CI deploy hook/ })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /Legacy importer/ })).toBeInTheDocument();
    expect(screen.getAllByText("Active")).toHaveLength(2);
    expect(screen.getByText("Revoked")).toBeInTheDocument();
  });

  it("renders an em dash for a key never used and a key that never expires", () => {
    renderTable();

    // LIVE has no expiry and UNUSED has neither a last use nor an expiry —
    // three dashes: a measurement nobody took is not a measurement of zero.
    expect(screen.getAllByText("—")).toHaveLength(3);
  });

  it("offers Revoke only on live rows, named per key for assistive tech", async () => {
    const user = userEvent.setup();
    const { onRevoke } = renderTable();

    // No revoke for the revoked row: the action is one-way and already taken.
    // (Regex, not the spaced literal: jsdom's accessible-name computation
    // joins the hidden suffix without the space real browsers keep.)
    expect(
      screen.queryByRole("button", { name: /Revoke.*Legacy importer/ }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Revoke.*CI deploy hook/ }));
    expect(onRevoke).toHaveBeenCalledWith(LIVE);
  });

  it("drops the Actions column entirely for a viewer — not present-but-empty", () => {
    renderTable({ canManage: false });

    expect(screen.queryByRole("button", { name: /Revoke/ })).not.toBeInTheDocument();
    // Five headers, not six: a header for a column no row can fill is a
    // promise the table never keeps.
    expect(screen.getAllByRole("columnheader")).toHaveLength(5);
  });

  it("shows the wait only on the row whose revoke is in flight", () => {
    renderTable({ pendingId: LIVE.id });

    expect(screen.getByRole("button", { name: /Revoke.*CI deploy hook/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Revoke.*Staging smoke tests/ })).toBeEnabled();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = renderTable();

    await expectNoAxeViolations(container);
    restore();
  });
});
