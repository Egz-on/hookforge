import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Field } from "./field";
import { Input } from "./input";

const meta = {
  title: "UI/Field",
  component: Field,
  args: {
    label: "Endpoint URL",
    required: true,
    children: (control) => <Input {...control} placeholder="https://api.example.com/hooks" />,
  },
  decorators: [
    (Story) => (
      <div className="max-w-sm">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Field>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const WithHelp: Story = {
  args: { help: "We POST every event here and retry with backoff on failure." },
};

export const WithError: Story = {
  args: {
    error: "Enter an absolute https:// URL.",
    children: (control) => <Input {...control} defaultValue="api.example.com" />,
  },
};

/** The shape Phase 3's endpoint form uses for private-range / SSRF advisories. */
export const WithWarning: Story = {
  args: {
    warning: "This host resolves to a private range — deliveries may never leave your network.",
    children: (control) => <Input {...control} defaultValue="http://10.0.0.4/hooks" />,
  },
};

export const EverythingAtOnce: Story = {
  args: {
    help: "We POST every event here and retry with backoff on failure.",
    warning: "http:// is unencrypted in transit.",
    error: "Enter an absolute https:// URL.",
    children: (control) => <Input {...control} defaultValue="http://10.0.0.4/hooks" />,
  },
};
