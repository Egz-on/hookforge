import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RunOptions } from "axe-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AuditEntry } from "@/lib/domain/types";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { AuditLogTable } from "./audit-log-table";

/**
 * The virtualised ledger: the assertions here are about the *contract between
 * geometry and semantics* — only a window of rows is in the DOM, but the ARIA
 * tree still describes the whole table.
 *
 * jsdom has no layout, so left alone the scroll container measures 0×0 and the
 * virtualizer mounts nothing at all. react-virtual reads the container through
 * `offsetWidth`/`offsetHeight`, so those getters are stubbed to the
 * container's real CSS size (`estimateSize` supplies the row heights) — which
 * makes the mounted window a real, non-empty, strictly-smaller-than-the-data
 * set: exactly the property under test. `restoreMocks` puts the getters back
 * after each test.
 */
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(560);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(900);
});

const ISOLATED_AXE: RunOptions = {
  rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
};

function makeEntries(count: number): AuditEntry[] {
  const base = Date.UTC(2026, 6, 28, 12, 0, 0);
  return Array.from({ length: count }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    workspaceId: "c72b04f9-1d63-4e8a-b095-6f3d81a7c250",
    actorUserId: "3d9a5c17-84e0-4b62-9f31-7c05a2e6d418",
    action: "member.role_changed",
    resourceType: "workspace_member",
    resourceId: index === 0 ? null : `6c2e8f04-5d17-4a93-b8e0-${String(index).padStart(12, "0")}`,
    metadata: { sequence: index },
    ipAddress: null,
    createdAt: new Date(base - index * 60_000),
  }));
}

function renderTable(
  entries: readonly AuditEntry[],
  overrides: Partial<Parameters<typeof AuditLogTable>[0]> = {},
) {
  const onSelect = vi.fn();
  const onLoadMore = vi.fn();
  const view = render(
    <AuditLogTable
      entries={entries}
      selectedId={null}
      onSelect={onSelect}
      onLoadMore={onLoadMore}
      hasMore={false}
      isLoadingMore={false}
      {...overrides}
    />,
  );
  return { ...view, onSelect, onLoadMore };
}

describe("AuditLogTable", () => {
  it("announces the whole ledger while mounting only a window of it", () => {
    const entries = makeEntries(200);
    renderTable(entries);

    const table = screen.getByRole("table", { name: "Audit log" });
    // The header row is a row too — the ARIA count is the table's, not the
    // data's. An exact count only when `hasMore` is false: with more pages the
    // total is genuinely unknown, which the next test pins.
    expect(table).toHaveAttribute("aria-rowcount", "201");

    const rows = screen.getAllByRole("row");
    // Header plus the virtual window — far fewer than the 200 entries held.
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.length).toBeLessThan(100);

    // The window still knows where it sits: the first data row is row 2 of the
    // whole, not row 2 of the window.
    expect(rows[1]).toHaveAttribute("aria-rowindex", "2");
  });

  it("reports the unknown-total sentinel while more pages exist", () => {
    renderTable(makeEntries(50), { hasMore: true });

    // The offset contract carries no total, so the loaded count is not the
    // ledger's size — -1 is ARIA's way of letting the table say "unknown"
    // instead of announcing "row 50 of 50" about a history that keeps going.
    expect(screen.getByRole("table", { name: "Audit log" })).toHaveAttribute("aria-rowcount", "-1");
  });

  it("gives every mounted row the four cells under their column headers", () => {
    renderTable(makeEntries(3));

    const headers = screen.getAllByRole("columnheader").map((cell) => cell.textContent);
    expect(headers).toEqual(["Time", "Actor", "Action", "Target"]);

    const firstDataRow = screen.getAllByRole("row")[1]!;
    const cells = within(firstDataRow).getAllByRole("cell");
    expect(cells).toHaveLength(4);
    expect(cells[1]).toHaveTextContent("3d9a5c17");
    expect(cells[2]).toHaveTextContent("member.role_changed");
    // The first entry carries no resource id — an em dash, not a blank.
    expect(cells[3]).toHaveTextContent("—");
  });

  it("selects and deselects through the row's disclosure button", async () => {
    const user = userEvent.setup();
    const entries = makeEntries(3);
    const { onSelect, rerender, onLoadMore } = renderTable(entries);

    const firstRow = screen.getAllByRole("row")[1]!;
    const disclosure = within(firstRow).getByRole("button");
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    // The address the screen's close handler queries to hand focus back to
    // the row whose panel just closed.
    expect(disclosure).toHaveAttribute("data-entry-id", entries[0]!.id);

    await user.click(disclosure);
    expect(onSelect).toHaveBeenCalledWith(entries[0]);

    // The screen answers by passing the selection back down; the same button
    // now reads expanded and a second press means "close".
    rerender(
      <AuditLogTable
        entries={entries}
        selectedId={entries[0]!.id}
        onSelect={onSelect}
        onLoadMore={onLoadMore}
        hasMore={false}
        isLoadingMore={false}
      />,
    );

    const expanded = within(screen.getAllByRole("row")[1]!).getByRole("button");
    expect(expanded).toHaveAttribute("aria-expanded", "true");
    await user.click(expanded);
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it("pages through a button, and says so when the ledger is exhausted", async () => {
    const user = userEvent.setup();
    const { onLoadMore, rerender, onSelect } = renderTable(makeEntries(3), { hasMore: true });

    await user.click(screen.getByRole("button", { name: "Load more" }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    rerender(
      <AuditLogTable
        entries={makeEntries(3)}
        selectedId={null}
        onSelect={onSelect}
        onLoadMore={onLoadMore}
        hasMore={false}
        isLoadingMore={false}
      />,
    );

    // No total on the wire, so "that is all" has to be said out loud — an
    // absent button alone is indistinguishable from a failed page.
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
    expect(screen.getByText("That is every entry in this view.")).toBeInTheDocument();
  });

  it("keeps the in-flight pager focusable but inert", async () => {
    const user = userEvent.setup();
    const { onLoadMore } = renderTable(makeEntries(3), { hasMore: true, isLoadingMore: true });

    // `aria-disabled`, never `disabled`: disabling the focused element blurs
    // it to <body> in every real browser (jsdom doesn't emulate that, which is
    // why this asserts the attribute rather than where focus lands).
    const pager = screen.getByRole("button", { name: /Loading/ });
    expect(pager).not.toBeDisabled();
    expect(pager).toHaveAttribute("aria-disabled", "true");
    expect(pager).toHaveAttribute("aria-busy", "true");

    // The click guard does the double-fire prevention `disabled` used to.
    await user.click(pager);
    expect(onLoadMore).not.toHaveBeenCalled();
  });

  it("hands focus to the table when the exhausted pager unmounts under it", () => {
    const entries = makeEntries(3);
    const { rerender, onSelect, onLoadMore } = renderTable(entries, {
      hasMore: true,
      isLoadingMore: true,
    });

    screen.getByRole("button", { name: /Loading/ }).focus();

    // The short page arrives: `hasMore` flips false and the focused button
    // unmounts. Removal fires no blur, so without the handoff a keyboard user
    // would restart from <body> at the top of the page.
    rerender(
      <AuditLogTable
        entries={entries}
        selectedId={null}
        onSelect={onSelect}
        onLoadMore={onLoadMore}
        hasMore={false}
        isLoadingMore={false}
      />,
    );

    expect(screen.getByRole("table", { name: "Audit log" })).toHaveFocus();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = renderTable(makeEntries(12), { hasMore: true });

    await expectNoAxeViolations(container, ISOLATED_AXE);
    restore();
  });
});
