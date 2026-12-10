import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogTrigger,
  type AlertDialogSize,
} from "./alert-dialog";
import { Button } from "./button";

const SIZES: AlertDialogSize[] = ["sm", "md"];

const meta = {
  title: "UI/AlertDialog",
  component: AlertDialogContent,
  args: {
    title: "Replay this delivery?",
    description:
      "Hookforge will clone the message and enqueue a brand-new delivery to the same endpoint. Replaying twice delivers twice.",
    size: "sm",
    cancelLabel: "Cancel",
    action: (
      <AlertDialogAction asChild>
        <Button>Replay</Button>
      </AlertDialogAction>
    ),
  },
  argTypes: {
    size: { control: "inline-radio", options: SIZES },
  },
  render: (args) => (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="ghost">Replay delivery</Button>
      </AlertDialogTrigger>
      <AlertDialogContent {...args}>
        <p className="text-muted text-[14px] leading-[1.6]">
          Delivery <span className="text-text font-mono">a41f7d06</span> to{" "}
          <span className="text-text font-mono">https://api.acme.dev/hooks</span>.
        </p>
      </AlertDialogContent>
    </AlertDialog>
  ),
} satisfies Meta<typeof AlertDialogContent>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const Medium: Story = { args: { size: "md" } };

/**
 * The controlled-pending shape: a plain `Button` with `loading` instead of a
 * Radix Action, so the dialog stays up while the mutation runs and the caller
 * closes it by flipping `open`.
 */
export const PendingAction: Story = {
  args: {
    action: (
      <Button loading onClick={() => undefined}>
        Replay
      </Button>
    ),
  },
};
