import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { Invitation } from "@/lib/domain/types";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { InvitationsTable } from "./invitations-table";

const NOW = Date.parse("2026-08-01T12:00:00.000Z");

const PENDING: Invitation = {
  id: "4b8e2f61-9c05-4d73-a1f8-3e6b0d92c547",
  workspaceId: "c72b04f9-1d63-4e8a-b095-6f3d81a7c250",
  email: "dana@hookforge.dev",
  role: "member",
  expiresAt: new Date("2026-08-03T09:30:00.000Z"),
  createdAt: new Date("2026-07-31T09:30:00.000Z"),
};

const EXPIRED: Invitation = {
  id: "8d3a1c96-2e74-4f08-b5d1-7a9c4e60f213",
  workspaceId: PENDING.workspaceId,
  email: "miriam@hookforge.dev",
  role: "viewer",
  expiresAt: new Date("2026-06-04T10:00:00.000Z"),
  createdAt: new Date("2026-06-01T10:00:00.000Z"),
};

function renderTable(overrides: Partial<Parameters<typeof InvitationsTable>[0]> = {}) {
  const onRevoke = vi.fn();

  render(
    <InvitationsTable
      invitations={[PENDING, EXPIRED]}
      canManage
      now={NOW}
      onRevoke={onRevoke}
      {...overrides}
    />,
  );

  return { onRevoke };
}

describe("InvitationsTable", () => {
  it("derives the pill from expiresAt against the caller's clock — there is no status field", () => {
    renderTable();

    const pendingRow = screen.getByText("dana@hookforge.dev").closest("tr")!;
    expect(within(pendingRow).getByText("Pending")).toBeInTheDocument();

    const expiredRow = screen.getByText("miriam@hookforge.dev").closest("tr")!;
    expect(within(expiredRow).getByText("Expired")).toBeInTheDocument();
  });

  it("calls an invitation expired at the exact boundary instant, not one tick later", () => {
    renderTable({
      invitations: [{ ...PENDING, expiresAt: new Date(NOW) }],
    });

    expect(screen.getByText("Expired")).toBeInTheDocument();
    expect(screen.queryByText("Pending")).not.toBeInTheDocument();
  });

  it("names the role with the badge and the deadline with a real time element", () => {
    renderTable();

    expect(screen.getByText("Member")).toBeInTheDocument();
    expect(screen.getByText("Viewer")).toBeInTheDocument();

    const expiredRow = screen.getByText("miriam@hookforge.dev").closest("tr")!;
    expect(expiredRow.querySelector("time")).not.toBeNull();
  });

  it("hands the whole invitation to onRevoke, named per row for assistive tech", async () => {
    const user = userEvent.setup();
    const { onRevoke } = renderTable();

    // `.*` where the browser has a space: jsdom's accessible-name computation
    // trims the VisuallyHidden suffix's leading space (Chromium keeps it).
    await user.click(
      screen.getByRole("button", { name: /Revoke.*the invitation for dana@hookforge\.dev/ }),
    );

    expect(onRevoke).toHaveBeenCalledWith(PENDING);
  });

  it("offers a viewer no Revoke at all — unmounted, not disabled", () => {
    renderTable({ canManage: false });

    expect(screen.queryByRole("button", { name: /Revoke/ })).not.toBeInTheDocument();
  });

  it("explains an empty list instead of rendering a bare table", () => {
    renderTable({ invitations: [] });

    expect(screen.getByText("No pending invitations")).toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <InvitationsTable invitations={[PENDING, EXPIRED]} canManage now={NOW} onRevoke={vi.fn()} />,
    );
    await expectNoAxeViolations(container);
    restore();
  });
});
