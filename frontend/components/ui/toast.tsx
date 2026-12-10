"use client";

import * as ToastPrimitive from "@radix-ui/react-toast";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

import { cn } from "@/lib/utils/cn";

import { CLOSE_BUTTON, CloseIcon } from "./close-icon";
import { VisuallyHidden } from "./visually-hidden";

export type ToastTone = "success" | "error" | "info";

/**
 * Tone is carried by a coloured marker *and* a word, because a toast that only
 * differs by hue says nothing to a screen reader or to a colour-blind reader.
 * Status tokens, never the accent: a toast reports an outcome, it is not a
 * control.
 */
const TONE: Record<ToastTone, { marker: string; label: string }> = {
  success: { marker: "bg-success", label: "Success" },
  error: { marker: "bg-failed", label: "Error" },
  info: { marker: "bg-pending", label: "Information" },
};

/**
 * Radix's provider, re-exported so the queue owner stays in this layer's
 * vocabulary instead of importing the primitive package itself.
 */
export const ToastPrimitiveProvider = ToastPrimitive.Provider;

export type ToastViewportProps = ComponentPropsWithoutRef<typeof ToastPrimitive.Viewport>;

/**
 * Fixed, and deliberately not a focus trap: toasts interrupt whatever the user
 * was doing, so the viewport only becomes reachable through Radix's F8 hotkey
 * and its tab proxies — focus is never taken from the page. Radix also drops
 * pointer events on the wrapper while the queue is empty, so this fixed corner
 * never swallows a click.
 *
 * `z-[60]`, one step above the dialog's `z-50`: the dialog portals to the end of
 * `<body>` and would otherwise paint over a toast at an equal z, and a toast
 * that a modal buries is a toast the user was shown and never saw.
 */
export function ToastViewport({ className, ...props }: ToastViewportProps) {
  return (
    <ToastPrimitive.Viewport
      className={cn(
        "fixed right-0 bottom-0 z-[60] m-0 flex w-full max-w-[400px] list-none flex-col gap-2.5 p-4",
        className,
      )}
      {...props}
    />
  );
}

export interface ToastProps extends Omit<
  ComponentPropsWithoutRef<typeof ToastPrimitive.Root>,
  "title"
> {
  tone?: ToastTone;
  title: ReactNode;
  description?: ReactNode;
  /** Milliseconds on screen. Radix pauses this on hover and on focus. */
  duration?: number;
  closeLabel?: string;
}

export function Toast({
  tone = "info",
  title,
  description,
  closeLabel = "Dismiss",
  className,
  children,
  ...props
}: ToastProps) {
  return (
    <ToastPrimitive.Root
      className={cn(
        // `pointer-events-auto` on the root, NOT the viewport: an open modal
        // dialog sets `pointer-events: none` on <body>, which the viewport
        // inherits, deadening Dismiss and hover-to-pause. Each toast opts back
        // in; the viewport keeps Radix's empty-queue `none` so the fixed corner
        // never swallows a click when nothing is showing.
        "border-hairline bg-raised shadow-panel pointer-events-auto flex items-start gap-3 rounded-[13px] border p-3.5",
        // Swipe-to-dismiss is Radix's: it writes the offset onto these custom
        // properties and we only spend them. Both axes, because `swipeDirection`
        // is a provider prop — Radix clamps the off-axis to 0 and puts all the
        // movement on the other one, so reading only x freezes a vertical swipe.
        // The transition is suppressed while the finger is down so the toast
        // tracks the pointer exactly.
        "translate-x-[var(--radix-toast-swipe-move-x,0px)] translate-y-[var(--radix-toast-swipe-move-y,0px)] data-[swipe=move]:transition-none",
        "motion-safe:transition-[opacity,translate] motion-safe:duration-200 motion-safe:ease-[var(--ease-out)]",
        "motion-safe:starting:translate-x-3 motion-safe:starting:opacity-0",
        // Exits through the right edge it entered from; a swiped toast carries
        // on from where the finger let go (globals.css).
        "hf-exit-toast",
        className,
      )}
      {...props}
    >
      <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", TONE[tone].marker)} aria-hidden />

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <ToastPrimitive.Title className="text-[14px] font-semibold">
          <VisuallyHidden>{TONE[tone].label}: </VisuallyHidden>
          {title}
        </ToastPrimitive.Title>
        {description ? (
          <ToastPrimitive.Description className="text-muted text-[13px] leading-[1.55] text-pretty">
            {description}
          </ToastPrimitive.Description>
        ) : null}
        {children}
      </div>

      <ToastPrimitive.Close className={cn(CLOSE_BUTTON, "rounded-[9px]")}>
        <CloseIcon />
        <VisuallyHidden>{closeLabel}</VisuallyHidden>
      </ToastPrimitive.Close>
    </ToastPrimitive.Root>
  );
}
