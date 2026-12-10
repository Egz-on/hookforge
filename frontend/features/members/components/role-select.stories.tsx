import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { ASSIGNABLE_ROLES } from "@/lib/domain/capability";

import { RoleSelect } from "./role-select";

const meta = {
  title: "Features/Members/RoleSelect",
  component: RoleSelect,
  args: {
    value: "member",
    label: "Change role for member 3d9a5c17",
    onChange: () => undefined,
  },
  argTypes: {
    value: { control: "select", options: [...ASSIGNABLE_ROLES] },
  },
} satisfies Meta<typeof RoleSelect>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** The wait state a row wears while its own role change is in flight. */
export const Disabled: Story = {
  args: { disabled: true },
};
