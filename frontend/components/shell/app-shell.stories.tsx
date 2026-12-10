import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";

import { Panel } from "@/components/ui/panel";
import type { WorkspaceSummary } from "@/lib/domain/session";

import { AppShell } from "./app-shell";
import { CommandTrigger } from "./command-trigger";
import { NAV_ITEMS } from "./nav-items";
import { Sidebar } from "./sidebar";
import { TopBar } from "./top-bar";
import { UserMenu } from "./user-menu";
import { WorkspaceSwitcher } from "./workspace-switcher";

const ACME: WorkspaceSummary = { id: "ws_7c1e4a02", name: "Acme Payments", role: "owner" };
const CURRENT_PATH = "/deliveries";

function Content() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-[24px] font-semibold tracking-[-0.01em]">Deliveries</h1>
      <Panel header="Recent deliveries">
        The content region owns its own scroll, so a long table moves under a top bar that never
        leaves.
      </Panel>
    </div>
  );
}

const meta = {
  title: "Shell/AppShell",
  component: AppShell,
  // `fullscreen`: the shell is `h-dvh` by construction and a padded canvas would
  // scroll the whole frame rather than the content region.
  parameters: { layout: "fullscreen" },
  args: {
    topBar: (
      <TopBar
        workspaceSwitcher={
          <WorkspaceSwitcher
            current={ACME}
            workspaces={[ACME]}
            onSelect={() => {}}
            onAdd={() => {}}
          />
        }
        commandTrigger={<CommandTrigger onOpen={() => {}} />}
        userMenu={
          <UserMenu
            email="ada@example.com"
            theme="dark"
            onToggleTheme={() => {}}
            onLogout={() => {}}
          />
        }
      />
    ),
    sidebar: (
      <Sidebar
        items={NAV_ITEMS}
        collapsed={false}
        onToggleCollapsed={() => {}}
        currentPath={CURRENT_PATH}
      />
    ),
    children: <Content />,
  },
} satisfies Meta<typeof AppShell>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const CollapsedSidebar: Story = {
  args: {
    sidebar: (
      <Sidebar
        items={NAV_ITEMS}
        collapsed
        onToggleCollapsed={() => {}}
        currentPath={CURRENT_PATH}
      />
    ),
  },
};

/** Chrome with nothing behind it — what the `(app)` loading state mounts. */
export const BeforeTheSessionResolves: Story = {
  args: {
    topBar: <TopBar commandTrigger={<CommandTrigger onOpen={() => {}} />} />,
    sidebar: (
      <Sidebar
        items={NAV_ITEMS}
        collapsed={false}
        onToggleCollapsed={() => {}}
        currentPath={CURRENT_PATH}
      />
    ),
  },
};

/**
 * Wired: collapsing works, and Tab from the top of the frame reaches the skip
 * link before anything else — the one behaviour a static story cannot show.
 *
 * The theme item only flips its own label here. The real one is `useTheme`,
 * which stamps `<html>`; a story that reached for it would drag a provider into
 * a component that deliberately takes the resolved theme as a prop.
 */
export const Interactive: Story = {
  render: () => <LiveShell />,
};

function LiveShell() {
  const [collapsed, setCollapsed] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">("dark");

  return (
    <AppShell
      topBar={
        <TopBar
          workspaceSwitcher={
            <WorkspaceSwitcher
              current={ACME}
              workspaces={[ACME]}
              onSelect={() => {}}
              onAdd={() => {}}
            />
          }
          commandTrigger={<CommandTrigger onOpen={() => {}} />}
          userMenu={
            <UserMenu
              email="ada@example.com"
              theme={theme}
              onToggleTheme={() => setTheme((value) => (value === "dark" ? "light" : "dark"))}
              onLogout={() => {}}
            />
          }
        />
      }
      sidebar={
        <Sidebar
          items={NAV_ITEMS}
          collapsed={collapsed}
          onToggleCollapsed={() => setCollapsed((value) => !value)}
          currentPath={CURRENT_PATH}
        />
      }
    >
      <Content />
    </AppShell>
  );
}
