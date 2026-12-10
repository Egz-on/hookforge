import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { WORKSPACE_ROLES } from "@/lib/domain/capability";

import { RoleBadge, type RoleBadgeSize } from "./role-badge";

const SIZES: RoleBadgeSize[] = ["sm", "md"];

const meta = {
  title: "UI/RoleBadge",
  component: RoleBadge,
  args: { role: "admin" },
  argTypes: {
    role: { control: "select", options: [...WORKSPACE_ROLES] },
    size: { control: "select", options: SIZES },
  },
} satisfies Meta<typeof RoleBadge>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/**
 * All four ranks side by side: owner and admin carry full-strength text, the
 * read-only ranks stay muted — emphasis, never a status colour, because a role
 * is a fact and not a delivery state.
 */
export const Roles: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-center gap-3">
      {WORKSPACE_ROLES.map((role) => (
        <RoleBadge key={role} {...args} role={role} />
      ))}
    </div>
  ),
};

export const Sizes: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-center gap-3">
      {SIZES.map((size) => (
        <RoleBadge key={size} {...args} size={size} />
      ))}
    </div>
  ),
};
