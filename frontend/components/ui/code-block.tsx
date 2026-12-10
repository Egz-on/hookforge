import type { ReactNode } from "react";

import { cn } from "@/lib/utils/cn";

import { CopyButton } from "./copy-button";

/**
 * The framed code surface for docs and SDK pages. The code arrives *already
 * highlighted at build time* (Shiki) in one of two shapes:
 *
 *  - `children` — token spans compiled through the MDX pipeline; the `pre` map
 *    in `components/docs/mdx-components.tsx` forwards them here, or
 *  - `html` — a pre-rendered string from `lib/content/highlight` for code that
 *    never passes through MDX (the SDK pages' snippets).
 *
 * Either way this stays a server component; the only JavaScript in a code
 * block is the `CopyButton` island (decision #8), and only when `raw` is
 * provided — a block nobody should paste (ASCII diagrams) renders no button.
 */
export interface CodeBlockProps {
  /** Fence language, shown as the header label. */
  language?: string;
  /** The un-highlighted source, for the clipboard. */
  raw?: string;
  /** Pre-rendered Shiki HTML (standalone path). Mutually exclusive with children. */
  html?: string;
  children?: ReactNode;
  className?: string;
  /** Forwarded to the inner `<pre>` (MDX path) so Shiki's classes survive. */
  preClassName?: string;
}

const COPY_CLASS =
  "border-hairline bg-raised text-muted hover:border-accent hover:text-text inline-flex h-7 cursor-pointer items-center rounded-[7px] border px-2.5 font-mono text-[11px] font-semibold transition-colors";

export function CodeBlock({
  language,
  raw,
  html,
  children,
  className,
  preClassName,
}: CodeBlockProps) {
  return (
    <figure
      className={cn(
        "doc-code border-hairline bg-panel my-5 overflow-hidden rounded-[13px] border",
        className,
      )}
    >
      <figcaption className="border-hairline flex min-h-9 items-center justify-between gap-3 border-b bg-[color-mix(in_srgb,var(--hairline)_26%,transparent)] px-3.5 py-1.5">
        <span className="text-faint font-mono text-[11px] tracking-[0.14em] uppercase">
          {language ?? "code"}
        </span>
        {raw !== undefined ? <CopyButton value={raw} className={COPY_CLASS} /> : null}
      </figcaption>

      {/* A horizontally scrollable region must be keyboard-reachable (axe:
          scrollable-region-focusable) — tabIndex plus a named region gives
          keyboard users the same access trackpad users get. */}
      {html !== undefined ? (
        <div
          className="doc-code-scroll"
          tabIndex={0}
          role="region"
          aria-label={`${language ?? "code"} sample`}
          // First-party, build-time Shiki output — never user content.
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <div
          className="doc-code-scroll"
          tabIndex={0}
          role="region"
          aria-label={`${language ?? "code"} sample`}
        >
          <pre className={preClassName}>{children}</pre>
        </div>
      )}
    </figure>
  );
}
