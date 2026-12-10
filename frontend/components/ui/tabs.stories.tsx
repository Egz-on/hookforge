import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Tabs, TabsContent, TabsList, TabsTrigger, type TabsVariant } from "./tabs";

const VARIANTS: TabsVariant[] = ["line", "segmented"];

const PANELS = [
  { value: "request", label: "Request", body: "POST https://api.acme.dev/hooks/stripe" },
  { value: "response", label: "Response", body: "202 Accepted — 84 ms" },
  { value: "attempts", label: "Attempts", body: "3 attempts, last at 14:02:11 UTC" },
];

const meta = {
  title: "UI/Tabs",
  component: Tabs,
  args: { defaultValue: "request", variant: "line" },
  argTypes: { variant: { control: "inline-radio", options: VARIANTS } },
  render: (args) => (
    <Tabs {...args}>
      <TabsList aria-label="Delivery detail">
        {PANELS.map((panel) => (
          <TabsTrigger key={panel.value} value={panel.value}>
            {panel.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {PANELS.map((panel) => (
        <TabsContent key={panel.value} value={panel.value} className="font-mono text-[13px]">
          {panel.body}
        </TabsContent>
      ))}
    </Tabs>
  ),
} satisfies Meta<typeof Tabs>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Line: Story = {};

export const Segmented: Story = {
  args: { variant: "segmented" },
};

export const WithDisabledTab: Story = {
  render: (args) => (
    <Tabs {...args}>
      <TabsList aria-label="Delivery detail">
        <TabsTrigger value="request">Request</TabsTrigger>
        <TabsTrigger value="response">Response</TabsTrigger>
        <TabsTrigger value="replay" disabled>
          Replay
        </TabsTrigger>
      </TabsList>
      <TabsContent value="request">The payload as it left the dispatcher.</TabsContent>
      <TabsContent value="response">What the endpoint sent back.</TabsContent>
      <TabsContent value="replay">Replay is not available for this delivery.</TabsContent>
    </Tabs>
  ),
};
