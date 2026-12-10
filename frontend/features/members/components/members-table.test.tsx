import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { Member } from "@/lib/domain/types";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { MembersTable } from "./members-table";

const OWNER: Member = {
  workspaceId: "c72b04f9-1d63-4e8a-b095-6f3d81a7c250",
  userId: "3d9a5c17-84e0-4b62-9f31-7c05a2e6d418",
  role: "owner",
  joinedAt: new Date("2026-01-14T09:12:00.000Z"),
};

const ADMIN: Member = {
  workspaceId: OWNER.workspaceId,
  userId: "7b2e4f80-1c5d-4a96-8e37-0d64b1a9c2f5",
  role: "admin",
  joinedAt: new Date("2026-03-02T14:05:00.000Z"),
};

const MEMBERS: Member[] = [OWNER, ADMIN];

function renderTable(overrides: Partial<Parameters<typeof MembersTable>[0]> = {}) {
  const onChangeRole = vi.fn();
  const onRemove = vi.fn();

  render(
    <MembersTable
      members={MEMBERS}
      currentUserId={OWNER.userId}
      canManage
      onChangeRole={onChangeRole}
      onRemove={onRemove}
      {...overrides}
    />,
  );

  return { onChangeRole, onRemove };
}

describe("MembersTable", () => {
  it("names rows by short id and marks only the signed-in member as You", () => {
    renderTable();

    expect(screen.getByText("3d9a5c17")).toBeInTheDocument();
    expect(screen.getByText("7b2e4f80")).toBeInTheDocument();
    expect(screen.getAllByText("You")).toHaveLength(1);

    const ownRow = screen.getByText("3d9a5c17").closest("tr")!;
    expect(within(ownRow).getByText("You")).toBeInTheDocument();
  });

  it("offers the owner's row nothing to press — the single-owner guard is a row fact", () => {
    renderTable();

    const ownerRow = screen.getByText("3d9a5c17").closest("tr")!;
    expect(within(ownerRow).getByText("Owner")).toBeInTheDocument();
    expect(within(ownerRow).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(ownerRow).queryByRole("button", { name: /Remove/ })).not.toBeInTheDocument();

    // …while the admin's row, same render, has both.
    const adminRow = screen.getByText("7b2e4f80").closest("tr")!;
    expect(
      within(adminRow).getByRole("combobox", { name: "Change role for member 7b2e4f80" }),
    ).toBeInTheDocument();
    // `.*` where the browser has a space: jsdom's accessible-name computation
    // trims the VisuallyHidden suffix's leading space (Chromium keeps it), so
    // an exact-string match would pass in one runtime and fail in the other.
    expect(
      within(adminRow).getByRole("button", { name: /Remove.*member 7b2e4f80/ }),
    ).toBeInTheDocument();
  });

  it("shows a viewer the facts and none of the controls", () => {
    renderTable({ canManage: false });

    expect(screen.getByText("Owner")).toBeInTheDocument();
    expect(screen.getByText("Admin")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Remove/ })).not.toBeInTheDocument();
  });

  it("reports a role choice with the row's user id", async () => {
    const user = userEvent.setup();
    const { onChangeRole } = renderTable();

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Change role for member 7b2e4f80" }),
      "viewer",
    );

    expect(onChangeRole).toHaveBeenCalledWith(ADMIN.userId, "viewer");
  });

  it("hands the whole member to onRemove — the confirm dialog needs more than an id", async () => {
    const user = userEvent.setup();
    const { onRemove } = renderTable();

    await user.click(screen.getByRole("button", { name: /Remove.*member 7b2e4f80/ }));

    expect(onRemove).toHaveBeenCalledWith(ADMIN);
  });

  it("locks only the pending row's controls", () => {
    renderTable({ pendingUserId: ADMIN.userId });

    expect(
      screen.getByRole("combobox", { name: "Change role for member 7b2e4f80" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: /Remove.*member 7b2e4f80/ })).toBeDisabled();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <MembersTable
        members={MEMBERS}
        currentUserId={OWNER.userId}
        canManage
        onChangeRole={vi.fn()}
        onRemove={vi.fn()}
      />,
    );
    await expectNoAxeViolations(container);
    restore();
  });
});
