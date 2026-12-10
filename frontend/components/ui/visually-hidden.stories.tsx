import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { VisuallyHidden } from "./visually-hidden";

const meta = {
  title: "UI/VisuallyHidden",
  component: VisuallyHidden,
  args: { children: "Delivery succeeded" },
} satisfies Meta<typeof VisuallyHidden>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * There is nothing to look at — that is the story. The panel below shows the
 * only thing worth checking visually: that the hidden text takes no space and
 * shifts nothing around it.
 */
export const Playground: Story = {
  render: (args) => (
    <p className="text-text text-sm">
      204
      <VisuallyHidden {...args} />
      <span className="text-muted"> · the status code is read aloud in full</span>
    </p>
  ),
};

export const AsACaption: Story = {
  render: () => (
    <table className="border-hairline w-full border text-sm">
      <VisuallyHidden as="caption">Recent deliveries</VisuallyHidden>
      <tbody>
        <tr>
          <td className="p-2">The caption exists for screen readers only.</td>
        </tr>
      </tbody>
    </table>
  ),
};
