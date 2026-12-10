import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";

import { NO_AUDIT_FILTERS, type AuditFilters } from "@/lib/domain/audit-filters";

import { AuditFilterBar } from "./audit-filter-bar";

/**
 * Controlled in every story, because the bar is: it holds no filters of its
 * own, and in the app the value round-trips through the URL.
 */
function ControlledBar({ initial = NO_AUDIT_FILTERS }: { initial?: AuditFilters }) {
  const [value, setValue] = useState<AuditFilters>(initial);
  return (
    <div className="flex w-[720px] max-w-full flex-col gap-4">
      <AuditFilterBar value={value} onChange={setValue} />
      <p className="text-muted font-mono text-[12px]">{JSON.stringify(value)}</p>
    </div>
  );
}

const meta = {
  title: "Audit/AuditFilterBar",
  component: AuditFilterBar,
  parameters: { layout: "centered" },
  // Satisfies the required props; every story renders the controlled wrapper,
  // which owns the real value.
  args: { value: NO_AUDIT_FILTERS, onChange: () => undefined },
  render: () => <ControlledBar />,
} satisfies Meta<typeof AuditFilterBar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** Every filter set at once — the Clear button appears only in this state. */
export const Filtered: Story = {
  render: () => (
    <ControlledBar
      initial={{
        action: "member.role_changed",
        resourceType: "workspace_member",
        from: "2026-07-01",
        to: "2026-07-21",
      }}
    />
  ),
};
