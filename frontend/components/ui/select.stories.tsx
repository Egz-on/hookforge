import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Select } from "./select";

const meta = {
  title: "UI/Select",
  component: Select,
  args: {
    children: (
      <>
        <option value="">Any status</option>
        <option value="pending">Pending</option>
        <option value="success">Success</option>
        <option value="dead_letter">Dead-letter</option>
      </>
    ),
  },
  decorators: [
    (Story) => (
      <div className="max-w-sm">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Select>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/**
 * The deliveries filter, as it actually appears: three statuses and an "any".
 * `retrying` and `failed` are deliberately absent — the API cannot query them.
 */
export const DeliveryStatus: Story = {
  args: { defaultValue: "dead_letter" },
};

export const Invalid: Story = {
  args: { invalid: true },
};

export const Disabled: Story = {
  args: { disabled: true, defaultValue: "pending" },
};
