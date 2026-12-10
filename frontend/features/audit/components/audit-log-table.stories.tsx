import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";

import type { AuditEntry } from "@/lib/domain/types";

import { AuditLogTable } from "./audit-log-table";

const ACTIONS = [
  { action: "invitation.created", resourceType: "invitation" },
  { action: "invitation.accepted", resourceType: "workspace_member" },
  { action: "invitation.revoked", resourceType: "invitation" },
  { action: "member.role_changed", resourceType: "workspace_member" },
  { action: "member.removed", resourceType: "workspace_member" },
] as const;

/** A deep, deterministic history — the virtualizer's reason to exist. */
function makeEntries(count: number): AuditEntry[] {
  const base = Date.UTC(2026, 6, 28, 12, 0, 0);
  return Array.from({ length: count }, (_, index) => {
    const shape = ACTIONS[index % ACTIONS.length]!;
    return {
      id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      workspaceId: "c72b04f9-1d63-4e8a-b095-6f3d81a7c250",
      actorUserId: "3d9a5c17-84e0-4b62-9f31-7c05a2e6d418",
      action: shape.action,
      resourceType: shape.resourceType,
      resourceId:
        index % 7 === 0 ? null : `6c2e8f04-5d17-4a93-b8e0-${String(index).padStart(12, "0")}`,
      metadata: { sequence: index },
      ipAddress: null,
      createdAt: new Date(base - index * 60_000),
    };
  });
}

/** The screen's half of the contract, minimally: selection state and a fake pager. */
function ControlledTable({ count = 200, hasMore = true }: { count?: number; hasMore?: boolean }) {
  const [entries] = useState(() => makeEntries(count));
  const [selectedId, setSelectedId] = useState<string | null>(null);

  return (
    <div className="flex w-[860px] max-w-full flex-col gap-2">
      <AuditLogTable
        entries={entries}
        selectedId={selectedId}
        onSelect={(entry) => setSelectedId(entry?.id ?? null)}
        onLoadMore={() => undefined}
        hasMore={hasMore}
        isLoadingMore={false}
      />
      <p className="text-muted font-mono text-[12px]">selected: {selectedId ?? "none"}</p>
    </div>
  );
}

const meta = {
  title: "Audit/AuditLogTable",
  component: AuditLogTable,
  parameters: { layout: "centered" },
  // Satisfies the required props; every story renders the controlled wrapper.
  args: {
    entries: [],
    selectedId: null,
    onSelect: () => undefined,
    onLoadMore: () => undefined,
    hasMore: false,
    isLoadingMore: false,
  },
  render: () => <ControlledTable />,
} satisfies Meta<typeof AuditLogTable>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Scroll the container — only the visible window of the 200 rows is mounted. */
export const Playground: Story = {};

/** The last page has arrived: the end-of-ledger note replaces the button. */
export const EndOfLedger: Story = {
  render: () => <ControlledTable count={12} hasMore={false} />,
};
