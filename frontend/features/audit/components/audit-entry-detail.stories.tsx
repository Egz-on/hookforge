import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import type { AuditEntry } from "@/lib/domain/types";

import { AuditEntryDetail } from "./audit-entry-detail";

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

const meta = {
  title: "Audit/AuditEntryDetail",
  component: AuditEntryDetail,
  parameters: { layout: "centered" },
  args: { entry: ENTRY, onClose: () => undefined },
  render: (args) => (
    <div className="w-[720px] max-w-full">
      <AuditEntryDetail {...args} />
    </div>
  ),
} satisfies Meta<typeof AuditEntryDetail>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** Absent facts render as em dashes — an IP nobody recorded is not 0.0.0.0. */
export const SparseEntry: Story = {
  args: {
    entry: {
      ...ENTRY,
      action: "member.removed",
      resourceId: null,
      ipAddress: null,
      metadata: {},
    },
  },
};

/**
 * The reason the metadata block is text-only: values in that JSON are
 * attacker-influencable (an invite email is typed by whoever sends it), and
 * React's escaping renders this literal markup as characters, never as a node.
 */
export const HostileMetadata: Story = {
  args: {
    entry: {
      ...ENTRY,
      action: "invitation.created",
      resourceType: "invitation",
      metadata: {
        email: '<img src=x onerror=alert(1)>"@evil.example',
        note: "<script>alert(1)</script>",
      },
    },
  },
};
