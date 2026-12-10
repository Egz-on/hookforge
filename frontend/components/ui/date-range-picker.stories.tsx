import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";

import { DateRangePicker, type DateRangeValue } from "./date-range-picker";

/**
 * Controlled in every story, because the picker is: it holds no range of its
 * own, and in the app the value round-trips through the URL codec that owns
 * instant conversion.
 */
function ControlledPicker({ initial = { from: null, to: null } }: { initial?: DateRangeValue }) {
  const [value, setValue] = useState<DateRangeValue>(initial);
  return (
    <div className="flex flex-col items-start gap-4">
      <DateRangePicker value={value} onChange={setValue} />
      <p className="text-muted font-mono text-[12px]">{JSON.stringify(value)}</p>
    </div>
  );
}

const meta = {
  title: "UI/DateRangePicker",
  component: DateRangePicker,
  parameters: { layout: "centered" },
  // Satisfies the required props; every story renders the controlled wrapper,
  // which owns the real value.
  args: { value: { from: null, to: null }, onChange: () => undefined },
  render: () => <ControlledPicker />,
} satisfies Meta<typeof DateRangePicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** A window already applied — the trigger names the dates it holds. */
export const RangeActive: Story = {
  render: () => <ControlledPicker initial={{ from: "2026-07-01", to: "2026-07-21" }} />,
};

/** One bound only — an open-ended window is a legitimate filter, not an error. */
export const OpenEnded: Story = {
  render: () => <ControlledPicker initial={{ from: "2026-07-01", to: null }} />,
};
