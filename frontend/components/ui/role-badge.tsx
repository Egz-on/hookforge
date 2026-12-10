import type { WorkspaceRole } from "@/lib/domain/capability";
import { cn } from "@/lib/utils/cn";

/**
 * A role, worn as a pill — and deliberately a *neutral* one.
 *
 * `StatusPill` is the obvious template and the differences from it are the
 * decisions. No status tokens, because a role is not a delivery state: nothing
 * about "Admin" is succeeding or failing, and borrowing the amber/red family
 * would teach the eye an urgency that is not there. No accent either — accent
 * means "interactive", and this pill does nothing when pressed because it
 * cannot be pressed. What is left is the hairline tint the segmented controls
 * already sit on: the colour of "furniture", which is what a fact is.
 *
 * No dot, for the same reason. The dot on a status pill exists so five states
 * can be told apart at a squint; four roles need no glyph because the word is
 * the whole signal — and the word is always rendered. There is no children
 * prop at all, so no spelling of `RoleBadge` can render colour (or emphasis)
 * alone.
 */

/**
 * Exported so a picker and a badge can never disagree about what a role is
 * called — `RoleSelect` reads its option labels from this same map.
 */
export const ROLE_LABEL: Record<WorkspaceRole, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
  viewer: "Viewer",
};

/**
 * Owner and admin carry `text-text`, the read-only ranks stay muted. Emphasis
 * rather than hue: the scannable question about a roster is "who can change
 * things here", and weight answers it without inventing a fifth colour — while
 * the label keeps carrying the exact rank for anyone reading closely.
 */
const EMPHASIS: Record<WorkspaceRole, string> = {
  owner: "text-text",
  admin: "text-text",
  member: "text-muted",
  viewer: "text-muted",
};

export type RoleBadgeSize = "sm" | "md";

const SIZE: Record<RoleBadgeSize, string> = {
  sm: "px-2 py-px text-[10px]",
  md: "px-[9px] py-[3px] text-[11px]",
};

export interface RoleBadgeProps {
  role: WorkspaceRole;
  size?: RoleBadgeSize;
  className?: string;
}

export function RoleBadge({ role, size = "md", className }: RoleBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full font-mono font-semibold",
        // The segmented-control well's tint — the one background in the system
        // that says "inert chrome" rather than "state" or "press me".
        "bg-[color-mix(in_srgb,var(--hairline)_55%,transparent)]",
        SIZE[size],
        EMPHASIS[role],
        className,
      )}
    >
      {ROLE_LABEL[role]}
    </span>
  );
}
