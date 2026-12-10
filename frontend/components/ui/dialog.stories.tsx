import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Button } from "./button";
import { Dialog, DialogClose, DialogContent, DialogTrigger, type DialogSize } from "./dialog";

const SIZES: DialogSize[] = ["sm", "md", "lg"];

const meta = {
  title: "UI/Dialog",
  component: DialogContent,
  args: {
    title: "Replay delivery",
    description: "The endpoint receives an identical payload with a fresh signature.",
    size: "md",
    dismissable: true,
  },
  argTypes: {
    size: { control: "inline-radio", options: SIZES },
  },
  render: (args) => (
    <Dialog>
      <DialogTrigger asChild>
        <Button>Replay delivery</Button>
      </DialogTrigger>
      <DialogContent
        {...args}
        footer={
          <>
            <DialogClose asChild>
              <Button variant="ghost">Cancel</Button>
            </DialogClose>
            <DialogClose asChild>
              <Button>Replay</Button>
            </DialogClose>
          </>
        }
      >
        <p className="text-muted text-[14px] leading-[1.6]">
          Delivery <span className="text-text font-mono">dlv_9f2c41</span> to{" "}
          <span className="text-text font-mono">https://api.acme.dev/hooks</span>.
        </p>
      </DialogContent>
    </Dialog>
  ),
} satisfies Meta<typeof DialogContent>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const Small: Story = { args: { size: "sm" } };

export const Large: Story = { args: { size: "lg" } };

export const WithoutDescription: Story = {
  args: { description: undefined },
};

/** No close button, no Escape, no outside click — the footer is the only exit. */
export const NotDismissable: Story = {
  args: { dismissable: false, title: "Rotate signing secret" },
};
