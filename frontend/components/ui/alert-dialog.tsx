"use client";

import * as AlertDialogPrimitive from "@radix-ui/react-alert-dialog";
import {
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
  type RefObject,
} from "react";

import { cn } from "@/lib/utils/cn";

import { Button } from "./button";

/**
 * The interrupting dialog, for decisions that mint state.
 *
 * `Dialog` is for looking at something; this is for being *asked* something.
 * Radix's alert-dialog gives that difference teeth: `role="alertdialog"`
 * announces urgently instead of politely, there is no close button, and an
 * outside click does nothing — the two footer controls are the only exits. That
 * is exactly the shape a replay confirmation needs, because each replay clones a
 * message into a brand-new delivery and a dismissal ambiguity ("did clicking
 * away confirm or cancel?") would be answered by a webhook arriving twice.
 *
 * Cancel is rendered by this component, always, and receives initial focus —
 * Radix's own default, kept on purpose so the key most people press when
 * startled (Enter, Escape, anything) lands on the safe answer. The *confirming*
 * control arrives from the caller as `action`, because only the caller knows
 * whether it should auto-close (wrap it in `AlertDialogAction`) or stay up
 * showing a `loading` state while a mutation runs (pass a plain `Button` and
 * close via controlled `open`) — a baked-in Action would foreclose the second.
 */

export type AlertDialogSize = "sm" | "md";

/**
 * No `lg`: an alert dialog holds a decision, not a document. Anything that
 * needs more room than `md` has outgrown an interruption and should be a page.
 */
const SIZE: Record<AlertDialogSize, string> = {
  sm: "max-w-[420px]",
  md: "max-w-[560px]",
};

export const AlertDialog = AlertDialogPrimitive.Root;
export const AlertDialogTrigger = AlertDialogPrimitive.Trigger;
/** Re-exported for callers whose confirming control should close on click. */
export const AlertDialogAction = AlertDialogPrimitive.Action;

export interface AlertDialogContentProps extends Omit<
  ComponentPropsWithoutRef<typeof AlertDialogPrimitive.Content>,
  "title"
> {
  /** Rendered as Radix's `Title`, so it *is* the dialog's `aria-labelledby`. */
  title: ReactNode;
  /** Rendered as Radix's `Description` and wired to `aria-describedby` when present. */
  description?: ReactNode;
  size?: AlertDialogSize;
  cancelLabel?: string;
  /**
   * The confirming control. Rendered after Cancel in the footer — reading
   * order puts the safe exit first, the consequential one last.
   */
  action: ReactNode;
}

export function AlertDialogContent({
  title,
  description,
  size = "sm",
  cancelLabel = "Cancel",
  action,
  className,
  children,
  onCloseAutoFocus,
  ...props
}: AlertDialogContentProps) {
  /**
   * Where focus goes home to. Radix's own close handler focuses its `Trigger`
   * ref and suppresses the focus scope's fallback — correct for the uncontrolled
   * anatomy, and a silent focus-to-`<body>` for the controlled one, where the
   * opener is an ordinary button (a table row's Replay) that Radix never met.
   * `CaptureOpener` records who had focus at the moment the dialog opened and
   * the close handler below restores them; with a real Trigger the captured
   * element *is* the trigger, so the two anatomies converge.
   */
  const openerRef = useRef<Element | null>(null);

  return (
    <AlertDialogPrimitive.Portal>
      <AlertDialogPrimitive.Overlay
        className={cn(
          "fixed inset-0 z-50 bg-[color-mix(in_srgb,var(--ink)_78%,transparent)] backdrop-blur-[2px]",
          // `starting:` is the entrance state, so reduced motion is the absence
          // of a rule rather than an override that could strand it at opacity 0.
          "motion-safe:transition-opacity motion-safe:duration-200 motion-safe:ease-[var(--ease-out)] motion-safe:starting:opacity-0",
          // The exit, keyed to Radix's `data-state="closed"` (globals.css).
          "hf-exit-fade",
        )}
      />
      <AlertDialogPrimitive.Content
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          if (event.defaultPrevented) return;
          // Pre-empt Radix's trigger-or-nothing default with a restore chain:
          // the opener; failing that (it is now disabled — a Replay button
          // spinning on its own mutation — or unmounted entirely), the nearest
          // opted-in container; failing that, the main landmark. Every rung is
          // checked by *outcome*, because `.focus()` on a disabled or detached
          // element is a silent no-op and `<body>` is where the user gets
          // dropped if nothing catches them.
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
          "motion-safe:transition-[opacity,scale] motion-safe:duration-200 motion-safe:ease-[var(--ease-out)]",
          "motion-safe:starting:scale-95 motion-safe:starting:opacity-0",
          "hf-exit-pop",
          SIZE[size],
          className,
        )}
        {...props}
      >
        <CaptureOpener openerRef={openerRef} />

        <div className="flex flex-col gap-1.5">
          <AlertDialogPrimitive.Title className="font-display text-[19px] font-semibold tracking-[-0.01em]">
            {title}
          </AlertDialogPrimitive.Title>
          {description ? (
            <AlertDialogPrimitive.Description className="text-muted text-[14px] leading-[1.6] text-pretty">
              {description}
            </AlertDialogPrimitive.Description>
          ) : null}
        </div>

        {children}

        <div className="flex flex-wrap justify-end gap-2.5">
          {/* Ghost, so the eye reads Cancel as the quiet option and the
              caller's `action` as the one that does something. */}
          <AlertDialogPrimitive.Cancel asChild>
            <Button variant="ghost">{cancelLabel}</Button>
          </AlertDialogPrimitive.Cancel>
          {action}
        </div>
      </AlertDialogPrimitive.Content>
    </AlertDialogPrimitive.Portal>
  );
}

/**
 * Records `document.activeElement` at the moment the dialog opens.
 *
 * It must be a *child of the primitive content*, because that is the subtree
 * Radix mounts per-open — `AlertDialogContent` itself renders from the first
 * page paint, when the focused element is nobody in particular. The read
 * happens in the lazy state initialiser: render runs before the commit in
 * which the focus scope moves focus into the dialog, so what it sees is the
 * control the user actually pressed.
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
