import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { UserMenu } from "./user-menu";

const meta = {
  title: "Shell/UserMenu",
  component: UserMenu,
  parameters: { layout: "centered" },
  args: {
    email: "ada@example.com",
    theme: "dark",
    onToggleTheme: () => {},
    onLogout: () => {},
  },
  argTypes: {
    theme: { control: "inline-radio", options: ["dark", "light"] },
  },
} satisfies Meta<typeof UserMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** The theme item is labelled by its effect, so it reads differently in each theme. */
export const OnLight: Story = { args: { theme: "light" } };

/**
 * No address: the JWT carries no email claim, so a session whose `/me` query has
 * not answered yet has nothing to show. The trigger stays named regardless.
 */
export const WithoutAnAddress: Story = { args: { email: null } };

/** A long address has to truncate rather than stretch the menu across the chrome. */
export const WithALongAddress: Story = {
  args: { email: "platform-integrations-oncall@a-very-long-company-domain.example" },
};
