import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Button } from "./button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./dropdown-menu";

const meta = {
  title: "UI/DropdownMenu",
  component: DropdownMenu,
  parameters: { layout: "centered" },
  render: () => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost">Delivery actions</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem>Replay delivery</DropdownMenuItem>
        <DropdownMenuItem>Copy delivery id</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem tone="danger">Delete endpoint</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
} satisfies Meta<typeof DropdownMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** A disabled item stays visible: a row that vanishes teaches the menu cannot be trusted. */
export const WithDisabledItem: Story = {
  render: () => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost">Workspace</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel className="tracking-[0.08em] uppercase">Workspace</DropdownMenuLabel>
        <DropdownMenuItem>acme</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled>Add workspace (Phase 6)</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
};

/** The tick is baked into `DropdownMenuRadioItem`, so no caller can ship an unmarked group. */
export const RadioGroup: Story = {
  render: () => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost">Filter by endpoint</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel className="tracking-[0.08em] uppercase">Endpoint</DropdownMenuLabel>
        <DropdownMenuRadioGroup value="ep_1">
          <DropdownMenuRadioItem value="ep_1">orders-service</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="ep_2">billing-service</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="ep_3">search-indexer</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
};

/** Right-aligned under a chrome control — the shell's own usage. */
export const AlignedToTheTrigger: Story = {
  render: () => (
    <div className="flex w-[520px] justify-end">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm">
            Account
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel className="tracking-[0.08em] uppercase">
            Signed in as
          </DropdownMenuLabel>
          <DropdownMenuItem>Switch to light theme</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem tone="danger">Log out</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  ),
};
