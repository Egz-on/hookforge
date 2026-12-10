import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RunOptions } from "axe-core";
import { describe, expect, it, vi } from "vitest";

import type { AuditEntry } from "@/lib/domain/types";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { AuditEntryDetail } from "./audit-entry-detail";

const ISOLATED_AXE: RunOptions = {
  rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
};

const ENTRY: AuditEntry = {
  id: "b8e21f36-9c04-4a57-bd28-6e1a3f90c572",
  workspaceId: "c72b04f9-1d63-4e8a-b095-6f3d81a7c250",
  actorUserId: "3d9a5c17-84e0-4b62-9f31-7c05a2e6d418",
  action: "member.role_changed",
  resourceType: "workspace_member",
  resourceId: "6c2e8f04-5d17-4a93-b8e0-1f74c6a9d325",
  metadata: { old_role: "viewer", new_role: "member" },
  ipAddress: "203.0.113.42",
  createdAt: new Date("2026-07-15T11:20:00.000Z"),
};

describe("AuditEntryDetail", () => {
  it("shows the full entry — actor, action, resource, ip and timestamp", () => {
    render(<AuditEntryDetail entry={ENTRY} onClose={vi.fn()} />);

    const panel = screen.getByRole("region", { name: "Audit entry details" });
    expect(panel).toHaveTextContent("member.role_changed");
    // The full actor id, not the table's shortened one — this panel is where
    // the whole fact lives.
    expect(panel).toHaveTextContent(ENTRY.actorUserId);
    expect(panel).toHaveTextContent(`workspace_member ${ENTRY.resourceId}`);
    expect(panel).toHaveTextContent("203.0.113.42");
    expect(panel).toHaveTextContent('"old_role": "viewer"');
  });

  it("renders absent facts as em dashes, not as blanks or zeros", () => {
    render(
      <AuditEntryDetail
        entry={{ ...ENTRY, resourceId: null, ipAddress: null }}
        onClose={vi.fn()}
      />,
    );

    // One dash per absent fact: the resource and the IP.
    expect(screen.getAllByText("—")).toHaveLength(2);
  });

  /**
   * The security assertion this component exists to pass. Metadata values are
   * attacker-influencable (an invite email is typed by whoever sends it), so a
   * `<script>` planted in one must come out as *characters* — and there must be
   * no script element anywhere, because nothing here may ever reach for
   * `dangerouslySetInnerHTML`.
   */
  it("renders hostile metadata as escaped text, never as markup", () => {
    const { container } = render(
      <AuditEntryDetail
        entry={{ ...ENTRY, metadata: { note: "<script>alert(1)</script>" } }}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeInTheDocument();
    expect(container.querySelector("script")).toBeNull();
    expect(document.querySelector("script")).toBeNull();
  });

  it("closes through its Close button", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<AuditEntryDetail entry={ENTRY} onClose={onClose} />);

    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<AuditEntryDetail entry={ENTRY} onClose={vi.fn()} />);

    await expectNoAxeViolations(container, ISOLATED_AXE);
    restore();
  });
});
