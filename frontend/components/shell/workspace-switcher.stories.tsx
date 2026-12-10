import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import type { WorkspaceSummary } from "@/lib/domain/session";

import { WorkspaceSwitcher } from "./workspace-switcher";

const ACME: WorkspaceSummary = { id: "ws_7c1e4a02", name: "Acme Payments", role: "owner" };

const meta = {
  title: "Shell/WorkspaceSwitcher",
  component: WorkspaceSwitcher,
  parameters: { layout: "centered" },
  args: {
    current: ACME,
    workspaces: [ACME],
    onSelect: () => {},
    onAdd: () => {},
  },
} satisfies Meta<typeof WorkspaceSwitcher>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One membership — the common case, and the one a registration produces. */
export const Default: Story = {};

/**
 * `/me` has not answered yet, or the account holds no membership at all. The
 * control names itself generically rather than disappearing and moving the top
 * bar out from under the pointer when the answer lands.
 */
export const NothingToShow: Story = {
  args: { current: null, workspaces: [] },
};

/** The case the switcher exists for: a real choice, with real names. */
export const MultipleWorkspaces: Story = {
  args: {
    workspaces: [ACME, { id: "ws_9b20f4d1", name: "Hookforge Dev", role: "member" }],
  },
};
