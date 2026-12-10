import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import type { Invitation } from "@/lib/domain/types";

import { InvitationsTable } from "./invitations-table";

/** A pinned instant, so the pending/expired split is deterministic in every story. */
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

const meta = {
  title: "Features/Invitations/InvitationsTable",
  component: InvitationsTable,
  args: {
    invitations: [PENDING, EXPIRED],
    canManage: true,
    now: NOW,
    onRevoke: () => undefined,
  },
} satisfies Meta<typeof InvitationsTable>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** What a viewer sees: the same rows, no Revoke column content. */
export const ReadOnly: Story = {
  args: { canManage: false },
};

export const Empty: Story = {
  args: { invitations: [] },
};
