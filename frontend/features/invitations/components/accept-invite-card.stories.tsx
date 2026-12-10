import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { AcceptInviteCard, type AcceptInviteState } from "./accept-invite-card";

const STATES: AcceptInviteState[] = ["form", "accepted", "invalid", "expired"];

const meta = {
  title: "Invitations/AcceptInviteCard",
  component: AcceptInviteCard,
  args: {
    state: "form",
    pending: false,
    onAccept: () => undefined,
  },
  argTypes: {
    state: { control: "select", options: STATES },
  },
} satisfies Meta<typeof AcceptInviteCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/**
 * All four states side by side. Each card owns its own viewport centring, so
 * the matrix scrolls rather than overlaps — the point is the copy per state,
 * not the composition.
 */
export const States: Story = {
  render: (args) => (
    <div className="flex flex-col">
      {STATES.map((state) => (
        <AcceptInviteCard key={state} {...args} state={state} />
      ))}
    </div>
  ),
};

/** The backend's own sentence lands on the field, verbatim. */
export const PasswordRequired: Story = {
  args: { passwordError: "A password is required to create your account" },
};

/** Rate limit and server trouble render in the form-level alert, not on a field. */
export const GeneralError: Story = {
  args: { generalError: "Too many attempts. Wait 30 seconds and try again." },
};

export const Pending: Story = {
  args: { pending: true },
};

/** The accepted panel can carry the joined role as plain text. */
export const AcceptedWithRole: Story = {
  args: { state: "accepted", acceptedRole: "member" },
};
