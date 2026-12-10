import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";

import { DEFAULT_TIME_RANGE, type TimeRange } from "@/lib/domain/time-range";

import { TimeRangePicker } from "./time-range-picker";

/**
 * Controlled in every story, because the picker is: it holds no range of its
 * own, and in the app the value round-trips through the URL.
 */
function ControlledPicker({ initial = DEFAULT_TIME_RANGE }: { initial?: TimeRange }) {
  const [value, setValue] = useState<TimeRange>(initial);
  return (
    <div className="flex flex-col items-start gap-4">
      <TimeRangePicker value={value} onChange={setValue} />
      <p className="text-muted font-mono text-[12px]">{JSON.stringify(value)}</p>
    </div>
  );
}

const meta = {
  title: "UI/TimeRangePicker",
  component: TimeRangePicker,
  parameters: { layout: "centered" },
  // Satisfies the required props; every story renders the controlled wrapper,
  // which owns the real value.
  args: { value: DEFAULT_TIME_RANGE, onChange: () => undefined },
  render: () => <ControlledPicker />,
} satisfies Meta<typeof TimeRangePicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** A custom window already applied — the segment names the dates it holds. */
export const CustomRangeActive: Story = {
  render: () => (
    <ControlledPicker initial={{ preset: "custom", since: "2026-07-01", until: "2026-07-21" }} />
  ),
};
