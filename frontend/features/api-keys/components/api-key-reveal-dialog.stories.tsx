import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { ApiKeyRevealDialog } from "./api-key-reveal-dialog";

/**
 * A fabricated secret, obviously: the point of the story is the trap — no
 * Escape, no close button, Done gated on the checkbox — not the value.
 */
const SECRET = {
  id: "5e9d3b72-1f48-4c06-a8d3-92b6e04f7c15",
  name: "CI deploy hook",
  rawKey: "hf_key_0123456789abcdef0123456789abcdef",
  createdAt: new Date("2026-07-31T09:15:00Z"),
};

const meta = {
  title: "Features/ApiKeys/ApiKeyRevealDialog",
  component: ApiKeyRevealDialog,
  args: {
    secret: SECRET,
    onClose: () => undefined,
  },
} satisfies Meta<typeof ApiKeyRevealDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** `null` is the closed state — the dialog renders nothing at all. */
export const Closed: Story = {
  args: { secret: null },
};
