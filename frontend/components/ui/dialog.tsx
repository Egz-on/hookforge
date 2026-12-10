"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
  type RefObject,
} from "react";

import { cn } from "@/lib/utils/cn";

import { CLOSE_BUTTON, CloseIcon } from "./close-icon";
import { VisuallyHidden } from "./visually-hidden";

export type DialogSize = "sm" | "md" | "lg";

const SIZE: Record<DialogSize, string> = {
  sm: "max-w-[420px]",
  md: "max-w-[560px]",
  lg: "max-w-[760px]",
};

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export interface DialogContentProps extends Omit<
  ComponentPropsWithoutRef<typeof DialogPrimitive.Content>,
  "title"
> {
  /** Rendered as Radix's `Title`, so it *is* the dialog's `aria-labelledby`. */
  title: ReactNode;
  /** Rendered as Radix's `Description` and wired to `aria-describedby` when present. */
  description?: ReactNode;
  size?: DialogSize;
  /**
   * When false the dialog can only be closed by an action inside it: no close
   * button, no Escape, no outside click. Radix still owns all three — we only
   * cancel its events, so the focus trap and restore keep working.
   */
  dismissable?: boolean;
  closeLabel?: string;
  footer?: ReactNode;
  /**
   * False for surfaces opened from the keyboard many times a day — the ⌘K
   * palette. Those open and close instantly: an entrance on something summoned
   * by a shortcut is latency the user feels on every press. Everything else
   * keeps the default fade-and-settle.
   */
  animated?: boolean;
}

export function DialogContent({
  title,
  description,
  size = "md",
  dismissable = true,
  closeLabel = "Close",
  footer,
  animated = true,
  className,
  children,
  onEscapeKeyDown,
  onPointerDownOutside,
  onCloseAutoFocus,
  ...props
}: DialogContentProps) {
  /**
   * Where focus goes home to on close. Radix restores to its `Trigger` — and
   * every dialog on the console's screens is *controlled*, opened by an
   * ordinary button Radix never met (a row's Edit, the toolbar's New rule), so
   * the default quietly dropped keyboard users on `<body>`. `CaptureOpener`
   * records who had focus when the content mounted and the handler below
   * restores them, falling back to an opted-in container and then the main
   * landmark when the opener is disabled or gone. With a real `DialogTrigger`
   * the captured element is the trigger, so both anatomies converge.
   */
  const openerRef = useRef<Element | null>(null);

  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        className={cn(
          "fixed inset-0 z-50 bg-[color-mix(in_srgb,var(--ink)_78%,transparent)] backdrop-blur-[2px]",
          // `starting:` is the entrance state, so reduced motion is the absence
          // of a rule rather than an override that could strand it at opacity 0.
          // The exit is `hf-exit-fade`, keyed to Radix's `data-state="closed"`
          // (globals.css) and gated on reduced motion there.
          animated &&
            "hf-exit-fade motion-safe:transition-opacity motion-safe:duration-200 motion-safe:ease-[var(--ease-out)] motion-safe:starting:opacity-0",
        )}
      />
      <DialogPrimitive.Content
        onEscapeKeyDown={(event) => {
          if (!dismissable) event.preventDefault();
          onEscapeKeyDown?.(event);
        }}
        onPointerDownOutside={(event) => {
          if (!dismissable) event.preventDefault();
          onPointerDownOutside?.(event);
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          if (event.defaultPrevented) return;
          event.preventDefault();
          const opener = openerRef.current;
          // `<body>` is what `CaptureOpener` records when a dialog was opened
          // programmatically in the same commit that unmounted the previous
          // focus holder (the create-form → reveal handoff does exactly this).
          // It IS an HTMLElement and it WILL take focus — a "successful"
          // restore that strands the next Tab at the top of the page — so it
          // is refused here and the chain falls through to the real rungs.
          if (opener instanceof HTMLElement && opener !== document.body) {
            opener.focus();
            if (document.activeElement === opener) return;
            const fallback = opener.closest<HTMLElement>("[data-dialog-focus-fallback]");
            if (fallback !== null) {
              fallback.focus();
              if (document.activeElement === fallback) return;
            }
          }
          document.getElementById("main")?.focus();
        }}
        className={cn(
          "fixed top-1/2 left-1/2 z-50 w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2",
          "border-hairline flex max-h-[85vh] flex-col gap-4 overflow-y-auto rounded-[15px] border",
          "bg-raised shadow-panel p-6",
          animated && [
            "motion-safe:transition-[opacity,scale] motion-safe:duration-200 motion-safe:ease-[var(--ease-out)]",
            "motion-safe:starting:scale-95 motion-safe:starting:opacity-0",
            "hf-exit-pop",
          ],
          SIZE[size],
          className,
        )}
        {...props}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <DialogPrimitive.Title className="font-display text-[19px] font-semibold tracking-[-0.01em]">
              {title}
            </DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="text-muted text-[14px] leading-[1.6] text-pretty">
                {description}
              </DialogPrimitive.Description>
            ) : null}
          </div>

          {dismissable ? (
            <DialogPrimitive.Close className={cn(CLOSE_BUTTON, "rounded-[10px]")}>
              <CloseIcon />
              <VisuallyHidden>{closeLabel}</VisuallyHidden>
            </DialogPrimitive.Close>
          ) : null}
        </div>

        <CaptureOpener openerRef={openerRef} />

        {children}

        {footer ? <div className="flex flex-wrap justify-end gap-2.5">{footer}</div> : null}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/**
 * Records `document.activeElement` at the moment the dialog opens.
 *
 * It must be a *child of the primitive content*, because that is the subtree
 * Radix mounts per-open — `DialogContent` itself can be rendered from the
 * first page paint. The read happens in the lazy state initialiser: render
 * runs before the commit in which the focus scope moves focus into the
 * dialog, so what it sees is the control the user actually pressed. (The same
 * mechanism lives in `alert-dialog.tsx`; kept as two private copies because a
 * shared export would invite use outside a Radix content subtree, where the
 * capture moment means nothing.)
 */
function CaptureOpener({ openerRef }: { openerRef: RefObject<Element | null> }) {
  const [opener] = useState<Element | null>(() =>
    typeof document === "undefined" ? null : document.activeElement,
  );

  useEffect(() => {
    openerRef.current = opener;
  }, [openerRef, opener]);

  return null;
}
