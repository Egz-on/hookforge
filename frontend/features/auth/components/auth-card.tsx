import type { ReactNode } from "react";

import { BrandMark } from "@/components/ui/brand-mark";
import { Panel } from "@/components/ui/panel";

/**
 * The lockup is re-declared here instead of imported from
 * `components/marketing/wordmark`: that file is a `composite`, and the
 * dependency rule gives `feature-components` no arrow to composite — importing
 * it fails lint. The mark itself is shared from `components/ui/brand-mark`, so
 * the two cannot drift into two different brands; only the name beside it is
 * restated.
 */
function AuthMark() {
  return (
    <span className="flex items-center gap-2.5">
      <BrandMark className="size-8 shrink-0" />
      <span className="font-display text-[19px] font-semibold tracking-[-0.01em]">Hookforge</span>
    </span>
  );
}

export interface AuthCardProps {
  title: string;
  subtitle?: ReactNode;
  /** The alt-action line under the card — "New to Hookforge? Create a workspace". */
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * The console's front door: one raised panel on the ink ground, the mark above
 * it, the alt action below it. The card deliberately does *not* render a
 * landmark — the route's `<main>` is the page's one content region, and nesting
 * a second landmark here would give a screen reader two places to call "main".
 *
 * It owns the viewport centring rather than leaving it to each page, because
 * every auth route wants exactly this and a page that forgot would render the
 * card jammed against the top edge.
 */
export function AuthCard({ title, subtitle, footer, children }: AuthCardProps) {
  return (
    <div
      data-enter
      className="flex min-h-dvh flex-col items-center justify-center gap-7 px-4 py-12"
    >
      <AuthMark />

      <Panel variant="raised" className="w-full max-w-[420px]" bodyClassName="px-6 py-6 sm:px-7">
        <h1 className="font-display text-[22px] leading-tight font-semibold tracking-[-0.01em]">
          {title}
        </h1>
        {subtitle ? <p className="text-muted mt-2 text-[14px] leading-[1.5]">{subtitle}</p> : null}

        <div className="mt-6">{children}</div>
      </Panel>

      {footer ? <p className="text-muted text-[13px]">{footer}</p> : null}
    </div>
  );
}

export interface AuthFormBannerProps {
  /** Form-level failure copy. Field-level messages belong on their `Field`. */
  message?: string | null;
}

/**
 * The form-level error banner. It lives beside the card rather than inside
 * either form because both forms need the *same* element, and an accessibility
 * affordance that gets copy-pasted is one that drifts.
 *
 * The `role="alert"` wrapper is mounted whether or not it has anything to say,
 * for the reason `Field`'s live region is: assistive tech announces changes
 * inside a region it is already watching, and a live region that appears
 * together with its first message is routinely missed.
 *
 * Not `empty:hidden` — that resolves to `display: none` and takes the region
 * back out of the accessibility tree. The empty wrapper is zero-height but still
 * a flex item, so the form's `gap-5` would add 20px above the first field; the
 * negative bottom margin cancels exactly that gap, and only while silent.
 */
export function AuthFormBanner({ message }: AuthFormBannerProps) {
  return (
    <div role="alert" className="empty:-mb-5">
      {message ? (
        <p className="border-failed text-failed-text rounded-[10px] border bg-[color-mix(in_srgb,var(--status-failed)_12%,transparent)] px-3.5 py-2.5 text-[13px] leading-[1.45]">
          {message}
        </p>
      ) : null}
    </div>
  );
}
