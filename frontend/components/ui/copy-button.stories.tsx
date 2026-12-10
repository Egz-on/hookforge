import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useRef } from "react";

import { CopyButton } from "./copy-button";

/** The strip's own trigger styling — the primitive itself ships unstyled on purpose. */
const CHROME =
  "border-hairline bg-panel text-muted hover:border-accent hover:text-text inline-flex h-[30px] cursor-pointer items-center rounded-[7px] border px-3 font-mono text-[11px] font-semibold transition-colors";

const meta = {
  title: "UI/CopyButton",
  component: CopyButton,
  args: { value: "pip install hookforge", className: CHROME },
} satisfies Meta<typeof CopyButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const CustomLabel: Story = {
  args: { label: "Copy secret", value: "whsec_9f2c41a7b0e34d5f" },
};

/**
 * Over plain HTTP, or with the clipboard permission denied, the button selects
 * the command instead so ⌘C still works. Storybook runs on a secure origin, so
 * this story shows the wiring rather than the denied path.
 */
export const WithFallbackSelection: Story = {
  render: (args) => <CommandWithFallback {...args} />,
};

function CommandWithFallback(args: React.ComponentProps<typeof CopyButton>) {
  const commandRef = useRef<HTMLSpanElement>(null);

  return (
    <div className="flex items-center gap-3 font-mono text-[13px]">
      <span ref={commandRef} className="text-text">
        {args.value}
      </span>
      <CopyButton {...args} fallbackRef={commandRef} />
    </div>
  );
}
