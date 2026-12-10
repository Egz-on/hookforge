import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";

import { ChartEmpty } from "./chart-empty";

const meta = {
  title: "UI/Charts/ChartEmpty",
  component: ChartEmpty,
  parameters: { layout: "padded" },
} satisfies Meta<typeof ChartEmpty>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const WithAction: Story = {
  args: {
    action: (
      <Button variant="secondary" size="sm">
        Widen to 7 days
      </Button>
    ),
  },
};

/** In situ: the quiet block standing where the three chart panels would be. */
export const InAPanel: Story = {
  render: () => (
    <Panel header="Trends" className="max-w-[720px]">
      <ChartEmpty
        action={
          <Button variant="secondary" size="sm">
            Widen to 7 days
          </Button>
        }
      />
    </Panel>
  ),
};
