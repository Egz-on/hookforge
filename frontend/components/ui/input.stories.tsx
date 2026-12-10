import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Input } from "./input";

const meta = {
  title: "UI/Input",
  component: Input,
  args: { placeholder: "https://api.example.com/hooks" },
  argTypes: {
    type: { control: "select", options: ["text", "password", "number", "email", "url"] },
  },
  decorators: [
    (Story) => (
      <div className="max-w-sm">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Input>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const Password: Story = {
  args: { type: "password", placeholder: "whsec_…", defaultValue: "whsec_hunter2" },
};

export const Number: Story = {
  args: { type: "number", placeholder: "3", defaultValue: 3 },
};

export const Invalid: Story = {
  args: { invalid: true, defaultValue: "not-a-url" },
};

export const Disabled: Story = {
  args: { disabled: true, defaultValue: "https://api.example.com/hooks" },
};
