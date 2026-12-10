import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Panel } from "./panel";

import { PermissionDeniedState } from "./permission-denied-state";

const meta = {
  title: "UI/PermissionDeniedState",
  component: PermissionDeniedState,
} satisfies Meta<typeof PermissionDeniedState>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** The whole route's answer — fills the content column like an empty state. */
export const Page: Story = {
  args: {
    title: "Audit log is admin-only",
    hint: "Viewing the audit trail requires the admin role in this workspace.",
  },
};

/** One gated region inside an otherwise-usable page. */
export const Section: Story = {
  render: () => (
    <Panel>
      <PermissionDeniedState
        variant="section"
        title="Invitations are hidden"
        hint="Sending and revoking invitations requires the admin role."
      />
    </Panel>
  ),
};
