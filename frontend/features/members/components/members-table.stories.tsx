import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import type { Member } from "@/lib/domain/types";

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

const VIEWER: Member = {
  workspaceId: OWNER.workspaceId,
  userId: "9f6a1d24-8b3c-4e07-a5d2-6c18e0b74f39",
  role: "viewer",
  joinedAt: new Date("2026-07-21T09:14:00.000Z"),
};

const MEMBERS: Member[] = [OWNER, ADMIN, VIEWER];

const meta = {
  title: "Features/Members/MembersTable",
  component: MembersTable,
  args: {
    members: MEMBERS,
    currentUserId: OWNER.userId,
    canManage: true,
    onChangeRole: () => undefined,
    onRemove: () => undefined,
  },
} satisfies Meta<typeof MembersTable>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** What a viewer sees: the same facts, none of the controls. */
export const ReadOnly: Story = {
  args: { canManage: false, currentUserId: VIEWER.userId },
};

/** One row's change in flight — its controls lock, its neighbours stay live. */
export const RowPending: Story = {
  args: { pendingUserId: ADMIN.userId },
};
