import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { CreateApiKeyDialog } from "./create-api-key-dialog";

const meta = {
  title: "Features/ApiKeys/CreateApiKeyDialog",
  component: CreateApiKeyDialog,
  args: {
    open: true,
    onOpenChange: () => undefined,
    onSubmit: () => undefined,
    pending: false,
  },
  argTypes: {
    pending: { control: "boolean" },
  },
} satisfies Meta<typeof CreateApiKeyDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** A 422 landed on the name — the server's message sits under the field it is about. */
export const ServerFieldError: Story = {
  args: { errors: { name: "String should have at most 255 characters" } },
};

/** In flight: the fields lock and the submit shows the wait. */
export const Pending: Story = {
  args: { pending: true },
};
