import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { StatTile, StatTileRow, type StatTileStatus } from "./stat-tile";

const STATUSES: Array<StatTileStatus | undefined> = [
  undefined,
  "success",
  "retrying",
  "dead_letter",
];

const meta = {
  title: "UI/StatTile",
  component: StatTile,
  args: { label: "Success rate", value: "99.2%", status: "success" },
  argTypes: {
    status: { control: "select", options: STATUSES },
    value: { control: "text" },
    hint: { control: "text" },
  },
} satisfies Meta<typeof StatTile>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** The dashboard's actual row: four tiles, one shelf, wrapping on a phone. */
export const DashboardRow: Story = {
  render: () => (
    <StatTileRow>
      <StatTile label="Success rate" value="99.2%" status="success" />
      <StatTile label="Dead-letter (24h)" value="3" status="dead_letter" />
      <StatTile label="p95 latency" value="812ms" hint="server-computed" />
      <StatTile label="In retry" value="2" status="retrying" hint="of newest pending page" />
    </StatTileRow>
  ),
};

/** "—" is a legitimate value: a measurement nobody took, not a zero. */
export const NoData: Story = {
  args: { label: "p95 latency", value: "—", hint: "server-computed", status: undefined },
};

export const Statuses: Story = {
  render: (args) => (
    <StatTileRow>
      {STATUSES.map((status) => (
        <StatTile {...args} key={status ?? "neutral"} label={status ?? "neutral"} status={status} />
      ))}
    </StatTileRow>
  ),
};
