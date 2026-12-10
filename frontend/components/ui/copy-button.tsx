"use client";

import { useState, type RefObject } from "react";

import { useCopyToClipboard } from "./use-copy-to-clipboard";

const LABEL = {
  idle: "Copy",
  copied: "Copied ✓",
  unavailable: "Selected",
} as const;

export interface CopyButtonProps {
  value: string;
  /** Selected as a fallback when the clipboard API is unavailable or denied. */
  fallbackRef?: RefObject<HTMLElement | null>;
  label?: string;
  className?: string;
}

export function CopyButton({ value, fallbackRef, label = "Copy", className }: CopyButtonProps) {
  const { status, copy } = useCopyToClipboard();
  const visibleLabel = status === "idle" ? label : LABEL[status];
  // The label crossfade answers a click, so it starts with one — otherwise
  // `@starting-style` would also fade "Copy" in on every page load.
  const [used, setUsed] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setUsed(true);
          void copy(value, fallbackRef?.current);
        }}
        // Pinned to the idle verb on purpose. The transient "Copied ✓" is
        // status, already announced once by the live region below — a name that
        // tracked it made screen readers that report focused-name changes
        // announce every click twice and then a third time when the 1.5s reset
        // fired.
        //
        // The label ALONE — never the value. The name used to append `value`
        // to disambiguate several copy buttons on one page, and that put a
        // second full copy of whatever was being copied into a DOM attribute.
        // For the reveal dialogs that value is a shown-once secret, and
        // Sentry's default click breadcrumb serializes `aria-label` into the
        // event — a scrubber-proof exfiltration path, because an opaque secret
        // inside a selector string has no key name and no recognisable shape.
        // Call sites that need distinct names pass distinct *labels*
        // ("Copy API key", "Copy signing secret"); a value is data, not a name.
        aria-label={label}
        className={className}
      >
        {/* Keyed by status, so each new label mounts and eases in from a
            2px blur: the blur blends "Copy" into "Copied ✓" as one change
            instead of two words swapping. */}
        <span
          key={status}
          className={
            used
              ? "inline-block motion-safe:transition-[opacity,filter] motion-safe:duration-200 motion-safe:ease-[ease] motion-safe:starting:opacity-0 motion-safe:starting:blur-[2px]"
              : undefined
          }
        >
          {visibleLabel}
        </span>
      </button>
      {/* The button's own label change is easy for a screen reader to miss
          mid-interaction; a dedicated live region is not. */}
      <span role="status" aria-live="polite" className="sr-only">
        {status === "copied" ? "Copied to clipboard" : null}
        {status === "unavailable" ? "Clipboard unavailable — command selected" : null}
      </span>
    </>
  );
}
