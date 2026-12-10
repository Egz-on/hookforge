import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { ErrorState } from "./error-state";

const meta = {
  title: "Feedback/ErrorState",
  component: ErrorState,
  args: {
    onRetry: () => {},
  },
  decorators: [
    (Story) => (
      <div className="w-full max-w-[560px]">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ErrorState>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The copy a caller gets for free — every failure has to say *something*. */
export const Playground: Story = {};

export const Specific: Story = {
  args: {
    title: "Deliveries are unavailable",
    description: "The API answered with a 503. Nothing was lost — the queue is still accepting.",
    retryLabel: "Reload deliveries",
  },
};

/** No retry: some failures have nothing to try again, and a dead button is worse than none. */
export const Terminal: Story = {
  args: {
    onRetry: undefined,
    title: "This workspace was removed",
    description: "Ask an owner to re-invite you, or switch to another workspace.",
  },
};
