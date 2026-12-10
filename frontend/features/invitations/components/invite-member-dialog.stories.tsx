import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { InviteMemberDialog } from "./invite-member-dialog";

const meta = {
  title: "Features/Invitations/InviteMemberDialog",
  component: InviteMemberDialog,
  args: {
    open: true,
    pending: false,
    onOpenChange: () => undefined,
    onSubmit: () => undefined,
  },
} satisfies Meta<typeof InviteMemberDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** The send in flight: fields lock, the submit shows the wait. */
export const Pending: Story = {
  args: { pending: true },
};

/** A server 422 landing on the field it is about, under the form's own copy. */
export const ServerErrors: Story = {
  args: {
    errors: { email: "value is not a valid email address" },
  },
};
