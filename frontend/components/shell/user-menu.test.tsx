import type { RunOptions } from "axe-core";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { UserMenu, type UserMenuProps } from "./user-menu";

const EMAIL = "ada@example.com";

/** See `components/ui/dropdown-menu.test.tsx` — portalled surfaces sit outside every landmark. */
const OVERLAY_AXE: RunOptions = {
  rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
};

function renderMenu(props: Partial<UserMenuProps> = {}) {
  return render(
    <UserMenu email={EMAIL} theme="dark" onToggleTheme={() => {}} onLogout={() => {}} {...props} />,
  );
}

async function openMenu(
  user: ReturnType<typeof userEvent.setup>,
  name = `Account menu for ${EMAIL}`,
) {
  const trigger = screen.getByRole("button", { name });
  await user.click(trigger);
  expect(await screen.findByRole("menu")).toBeInTheDocument();
  return trigger;
}

describe("UserMenu", () => {
  it("names its trigger after the account it opens", () => {
    renderMenu();

    expect(screen.getByRole("button", { name: `Account menu for ${EMAIL}` })).toBeInTheDocument();
  });

  /** The access JWT carries no email claim, so an unhinted session has nothing to show. */
  it("stays named when there is no address", async () => {
    const user = userEvent.setup();
    renderMenu({ email: null });

    await openMenu(user, "Account menu");

    expect(screen.getByRole("menu")).toHaveTextContent("Signed-in user");
  });

  it("shows the signed-in address inside the menu", async () => {
    const user = userEvent.setup();
    renderMenu();

    await openMenu(user);

    expect(screen.getByRole("menu")).toHaveTextContent(EMAIL);
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    renderMenu();

    const trigger = await openMenu(user);
    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it.each([
    ["dark", "Switch to light theme"],
    ["light", "Switch to dark theme"],
  ] as const)("labels the theme item by its effect when the theme is %s", async (theme, label) => {
    const onToggleTheme = vi.fn();
    const user = userEvent.setup();
    renderMenu({ theme, onToggleTheme });

    await openMenu(user);
    await user.click(screen.getByRole("menuitem", { name: label }));

    expect(onToggleTheme).toHaveBeenCalledTimes(1);
  });

  it("logs out from its own item", async () => {
    const onLogout = vi.fn();
    const user = userEvent.setup();
    renderMenu({ onLogout });

    await openMenu(user);
    await user.click(screen.getByRole("menuitem", { name: "Log out" }));

    expect(onLogout).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  });

  it.each(["dark", "light"] as const)(
    "has no axe violations while open in the %s theme",
    async (theme) => {
      const restore = withTheme(theme);
      const user = userEvent.setup();
      renderMenu({ theme });
      await openMenu(user);

      await expectNoAxeViolations(document.body, OVERLAY_AXE);
      restore();
    },
  );
});
