import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  type TableDensity,
} from "./table";

const DENSITIES: TableDensity[] = ["comfortable", "dense"];

const ROWS = [
  { id: "evt_01H8", event: "invoice.paid", status: "success", attempts: 1, ms: 142 },
  { id: "evt_01H9", event: "invoice.paid", status: "retrying", attempts: 3, ms: 8021 },
  { id: "evt_01HA", event: "customer.created", status: "failed", attempts: 6, ms: 30000 },
  { id: "evt_01HB", event: "customer.deleted", status: "pending", attempts: 0, ms: 0 },
];

function Header() {
  return (
    <TableHead>
      <TableRow>
        <TableHeaderCell>Event</TableHeaderCell>
        <TableHeaderCell>Status</TableHeaderCell>
        <TableHeaderCell numeric>Attempts</TableHeaderCell>
        <TableHeaderCell numeric>Latency</TableHeaderCell>
      </TableRow>
    </TableHead>
  );
}

const meta = {
  title: "UI/Table",
  component: Table,
  args: { caption: "Recent deliveries" },
  argTypes: { density: { control: "inline-radio", options: DENSITIES } },
  render: (args) => (
    <Table {...args}>
      <Header />
      <TableBody columnCount={4}>
        {ROWS.map((row) => (
          <TableRow key={row.id}>
            <TableCell className="font-mono text-[13px]">{row.event}</TableCell>
            <TableCell>{row.status}</TableCell>
            <TableCell numeric>{row.attempts}</TableCell>
            <TableCell numeric>{row.ms} ms</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  ),
} satisfies Meta<typeof Table>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const Dense: Story = { args: { density: "dense" } };

export const VisibleCaption: Story = { args: { captionVisible: true } };

/** The header only pins against a scroll container, so the wrapper is capped. */
export const StickyHeader: Story = {
  args: { className: "max-h-[180px]" },
  render: (args) => (
    <Table {...args}>
      <Header />
      <TableBody columnCount={4}>
        {[...ROWS, ...ROWS, ...ROWS].map((row, index) => (
          <TableRow key={`${row.id}-${index}`}>
            <TableCell className="font-mono text-[13px]">{row.event}</TableCell>
            <TableCell>{row.status}</TableCell>
            <TableCell numeric>{row.attempts}</TableCell>
            <TableCell numeric>{row.ms} ms</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  ),
};

export const Empty: Story = {
  render: (args) => (
    <Table {...args}>
      <Header />
      <TableBody columnCount={4} empty="No deliveries yet — send a test event to get started.">
        {[]}
      </TableBody>
    </Table>
  ),
};
