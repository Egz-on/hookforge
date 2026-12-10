import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import type { ApiKeySummary } from "@/lib/domain/types";

import { ApiKeysTable } from "./api-keys-table";

/**
 * Storyable without a query client because the table is pure: these rows are
 * hand-written view-models, one per state the columns can be in — live,
 * revoked, never used, and expiring.
 */
const ROWS: readonly ApiKeySummary[] = [
  {
    id: "5e9d3b72-1f48-4c06-a8d3-92b6e04f7c15",
    name: "CI deploy hook",
    isActive: true,
    createdAt: new Date("2026-06-20T09:15:00Z"),
    lastUsedAt: new Date("2026-07-30T22:10:00Z"),
    expiresAt: null,
  },
  {
    id: "b7c40e29-6a51-4d38-9f07-3c8a1d5e6b42",
    name: "Legacy importer",
    isActive: false,
    createdAt: new Date("2026-03-11T14:00:00Z"),
    lastUsedAt: new Date("2026-05-02T08:30:00Z"),
    expiresAt: new Date("2026-06-01T00:00:00Z"),
  },
  {
    id: "0f8a1c5d-3e72-4b96-8d04-6a2e9c7b5f31",
    name: "Staging smoke tests",
    isActive: true,
    createdAt: new Date("2026-07-28T11:00:00Z"),
    lastUsedAt: null,
    expiresAt: new Date("2026-12-31T00:00:00Z"),
  },
];

const meta = {
  title: "Features/ApiKeys/ApiKeysTable",
  component: ApiKeysTable,
  args: {
    apiKeys: ROWS,
    canManage: true,
    pendingId: null,
    onRevoke: () => undefined,
  },
  argTypes: {
    canManage: { control: "boolean" },
  },
} satisfies Meta<typeof ApiKeysTable>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** A viewer or member: the list is readable, the Actions column is absent entirely. */
export const ReadOnly: Story = {
  args: { canManage: false },
};

/** Only the row that asked shows the wait — its neighbours stay quiet. */
export const RevokePending: Story = {
  args: { pendingId: ROWS[0]!.id },
};
