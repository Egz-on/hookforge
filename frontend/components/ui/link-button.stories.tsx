import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { LinkButton, type LinkButtonProps } from "./link-button";

type LinkButtonVariant = NonNullable<LinkButtonProps["variant"]>;
type LinkButtonSize = NonNullable<LinkButtonProps["size"]>;

const VARIANTS: LinkButtonVariant[] = ["primary", "secondary"];
const SIZES: LinkButtonSize[] = ["sm", "md", "lg"];

const meta = {
  title: "UI/LinkButton",
  component: LinkButton,
  args: { children: "Read the quickstart →", href: "#" },
  argTypes: {
    variant: { control: "inline-radio", options: VARIANTS },
    size: { control: "select", options: SIZES },
  },
} satisfies Meta<typeof LinkButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-center gap-3">
      {VARIANTS.map((variant) => (
        <LinkButton key={variant} {...args} variant={variant}>
          {variant}
        </LinkButton>
      ))}
    </div>
  ),
};

export const Sizes: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-center gap-3">
      {SIZES.map((size) => (
        <LinkButton key={size} {...args} size={size}>
          {size}
        </LinkButton>
      ))}
    </div>
  ),
};

/** The CTA banner sits on its own gradient, so the secondary button drops the panel fill. */
export const UnfilledSecondary: Story = {
  args: { variant: "secondary", filled: false, size: "lg", children: "See how it works" },
};

export const External: Story = {
  args: {
    href: "https://github.com/Egz-on/hookforge",
    target: "_blank",
    rel: "noreferrer",
    children: "Star on GitHub",
  },
};
