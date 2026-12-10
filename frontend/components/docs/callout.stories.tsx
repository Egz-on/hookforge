import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Callout, type CalloutKind } from "./callout";

const KINDS: CalloutKind[] = ["note", "info", "warning", "danger"];

const meta = {
  title: "Docs/Callout",
  component: Callout,
  args: {
    children: "Deliveries are dispatched at most once per attempt.",
  },
  argTypes: {
    kind: { control: "select", options: KINDS },
  },
} satisfies Meta<typeof Callout>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Note: Story = {
  args: { kind: "note" },
};

export const Info: Story = {
  args: { kind: "info" },
};

export const Warning: Story = {
  args: { kind: "warning" },
};

export const Danger: Story = {
  args: { kind: "danger" },
};

/** MkDocs' titled admonitions carry their heading over as `title`. */
export const WithTitle: Story = {
  args: {
    kind: "warning",
    title: "Retries exhausted",
    children: "After the final attempt the delivery is marked failed and an alert may fire.",
  },
};
