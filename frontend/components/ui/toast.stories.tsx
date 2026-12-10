import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Toast, ToastPrimitiveProvider, ToastViewport, type ToastTone } from "./toast";

const TONES: ToastTone[] = ["success", "error", "info"];

const meta = {
  title: "UI/Toast",
  component: Toast,
  args: {
    tone: "success",
    title: "Delivery replayed",
    description: "dlv_9f2c41 was re-sent to https://api.acme.dev/hooks.",
    open: true,
    // Storybook is a shelf, not a timeline: a toast that vanishes after five
    // seconds cannot be inspected.
    duration: Infinity,
  },
  argTypes: {
    tone: { control: "inline-radio", options: TONES },
  },
  render: (args) => (
    <ToastPrimitiveProvider swipeDirection="right">
      <Toast {...args} />
      <ToastViewport />
    </ToastPrimitiveProvider>
  ),
} satisfies Meta<typeof Toast>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const Tones: Story = {
  render: (args) => (
    <ToastPrimitiveProvider swipeDirection="right">
      {TONES.map((tone) => (
        <Toast key={tone} {...args} tone={tone} title={`${tone} toast`} />
      ))}
      <ToastViewport />
    </ToastPrimitiveProvider>
  ),
};

export const TitleOnly: Story = {
  args: { description: undefined, title: "Signing secret rotated" },
};

export const AutoDismiss: Story = {
  args: { duration: 3000, title: "Dismisses in 3s", description: "Hover to pause the timer." },
};
