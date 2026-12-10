import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { VisuallyHidden } from "@/components/ui/visually-hidden";

export interface UserMenuProps {
  /**
   * `null` while the boot refresh is still deciding, and again for as long as
   * the `/me` query that carries the address has not answered — which on a cold
   * reload is every time. The access JWT carries no email claim, so there is no
   * second source to fall back to and no reason to hide the control until one
   * arrives.
   */
  email: string | null;
  /**
   * The *resolved* theme — `system` already collapsed by the caller. A menu item
   * can only offer one alternative, and Phase 1's toggle set the same precedent:
   * flip to the opposite of what is on screen.
   */
  theme: "dark" | "light";
  onToggleTheme(): void;
  onLogout(): void;
}

const UNKNOWN_EMAIL = "Signed-in user";

export function UserMenu({ email, theme, onToggleTheme, onLogout }: UserMenuProps) {
  const address = email?.trim() || null;
  const next = theme === "dark" ? "light" : "dark";

  return (
    <DropdownMenu>
      {/* The avatar is the whole trigger, so the name has to be spoken rather
          than seen. It leads with the word "Account" because the address alone
          reads as a piece of data, not as a control. */}
      <DropdownMenuTrigger className="border-hairline bg-raised text-text hover:border-accent grid size-11 shrink-0 cursor-pointer place-items-center rounded-full border text-[13px] font-semibold transition-colors">
        <span aria-hidden="true">{initialOf(address)}</span>
        <VisuallyHidden>
          {address === null ? "Account menu" : `Account menu for ${address}`}
        </VisuallyHidden>
      </DropdownMenuTrigger>

      <DropdownMenuContent>
        {/* Both lines live inside the one `Label` node: a bare `<p>` dropped
            between menu items is an unowned child of `role="menu"`, which is the
            kind of thing that passes review and fails an audit. */}
        <DropdownMenuLabel className="pb-2">
          <span className="block tracking-[0.08em] uppercase">Signed in as</span>
          <span className="text-text mt-1 block truncate text-[13px] font-medium tracking-normal normal-case">
            {address ?? UNKNOWN_EMAIL}
          </span>
        </DropdownMenuLabel>

        <DropdownMenuSeparator />

        {/* Labelled by its effect, not by its state: "Light theme" with a tick
            would need a checkbox item and a second reading to work out what
            pressing it does. `onSelect`, not `onClick`, so keyboard Enter and
            Space go through the same path Radix uses to close the menu. */}
        <DropdownMenuItem onSelect={onToggleTheme}>
          <ThemeIcon theme={theme} />
          Switch to {next} theme
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        <DropdownMenuItem tone="danger" onSelect={onLogout}>
          <LogoutIcon />
          Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The glyph is a stand-in for an avatar the backend does not serve. `?` when
 * there is no address — a blank circle looks like a failed image, and the
 * accessible name has already said the account is unnamed.
 */
function initialOf(address: string | null): string {
  return (address?.[0] ?? "?").toUpperCase();
}

function ThemeIcon({ theme }: { theme: "dark" | "light" }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
    >
      {theme === "dark" ? (
        // Going to light: a sun.
        <>
          <circle cx="8" cy="8" r="3" />
          <path d="M8 1v1.6M8 13.4V15M1 8h1.6M13.4 8H15M3 3l1.1 1.1M11.9 11.9L13 13M3 13l1.1-1.1M11.9 4.1L13 3" />
        </>
      ) : (
        // Going to dark: a crescent.
        <path d="M13.5 9.6A6 6 0 0 1 6.4 2.5a6 6 0 1 0 7.1 7.1z" strokeLinejoin="round" />
      )}
    </svg>
  );
}

function LogoutIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6.5 2.5H3.5v11h3" />
      <path d="M10 5.5L12.5 8 10 10.5M12.5 8h-6" />
    </svg>
  );
}
