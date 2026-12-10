import type { ReactNode } from "react";

import { EmptyState } from "./empty-state";

/**
 * What a gated surface shows instead of itself.
 *
 * A denied section is an *expected* state, not an error: the viewer's role
 * simply does not include the capability, and the honest rendering is a calm
 * explanation — not a red banner that reads as breakage, and not a blank space
 * that reads as a bug. Built on `EmptyState` so the two vocabularies ("nothing
 * here yet" / "nothing here for you") stay visually one family.
 *
 * The default copy names the *fix* (ask an admin) rather than the mechanism
 * (roles, capabilities): the person who hits this state is by definition the
 * person who cannot do anything about it from here.
 *
 * Presentational and gate-ignorant — `Can` and the screens decide *when* this
 * renders; this file only knows *what* it looks like. That is also why it can
 * live in `components/ui` and stay storyable without a provider in sight.
 */
export interface PermissionDeniedStateProps {
  title?: string;
  /** The sentence under the title — override to name the specific capability. */
  hint?: ReactNode;
  /**
   * `page` when the denial is the whole route's answer (fills the content
   * column); `section` when one region of an otherwise-usable page is gated
   * (compact, no lock glyph, sits inside a panel without dominating it).
   */
  variant?: "page" | "section";
  className?: string;
}

/** A padlock, drawn inline like every other glyph in the system — no icon dependency. */
function LockGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-5">
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

export function PermissionDeniedState({
  title = "You don't have access to this",
  hint = "Your role in this workspace doesn't include it. Ask a workspace admin if you need it.",
  variant = "page",
  className,
}: PermissionDeniedStateProps) {
  if (variant === "section") {
    return (
      <div className={className} role="note">
        <p className="text-muted text-[14px] leading-relaxed">
          <span className="text-text font-semibold">{title}.</span> {hint}
        </p>
      </div>
    );
  }

  return <EmptyState icon={<LockGlyph />} title={title} description={hint} className={className} />;
}
