import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Button } from "./button";
import { Panel, type PanelVariant } from "./panel";

const VARIANTS: PanelVariant[] = ["panel", "raised"];

const meta = {
  title: "UI/Panel",
  component: Panel,
  args: {
    children: "Deliveries are dispatched at most once per attempt.",
  },
  argTypes: {
    variant: { control: "select", options: VARIANTS },
  },
} satisfies Meta<typeof Panel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const Variants: Story = {
  render: (args) => (
    <div className="grid gap-4 sm:grid-cols-2">
      {VARIANTS.map((variant) => (
        <Panel key={variant} {...args} variant={variant} header={variant} />
      ))}
    </div>
  ),
};

export const WithHeaderAndFooter: Story = {
  args: {
    variant: "raised",
    header: "Endpoint · orders-service",
    footer: "Last delivery 2 minutes ago",
  },
};

export const WithAction: Story = {
  args: {
    header: "Signing secret",
    footer: <Button size="sm">Rotate</Button>,
  },
};

/** `as="section"` turns the panel into a landmark when it is a labelled region. */
export const AsSection: Story = {
  args: {
    as: "section",
    "aria-label": "Recent deliveries",
    header: "Recent deliveries",
  },
};
