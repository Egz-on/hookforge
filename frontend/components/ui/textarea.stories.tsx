import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Textarea } from "./textarea";

const meta = {
  title: "UI/Textarea",
  component: Textarea,
  args: { placeholder: "Anything, as long as it is JSON." },
  decorators: [
    (Story) => (
      <div className="max-w-lg">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Textarea>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** The send-test-event payload editor — a textarea and `JSON.parse`, no library. */
export const JsonPayload: Story = {
  args: {
    code: true,
    rows: 8,
    defaultValue: '{\n  "id": "test-1",\n  "amount": 4200\n}',
  },
};

export const Invalid: Story = {
  args: { code: true, invalid: true, defaultValue: "{ not json" },
};

export const Disabled: Story = {
  args: { disabled: true, defaultValue: "{}" },
};
