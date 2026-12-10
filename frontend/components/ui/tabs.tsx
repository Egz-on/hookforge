"use client";

import * as TabsPrimitive from "@radix-ui/react-tabs";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
} from "react";

import { cn } from "@/lib/utils/cn";

export type TabsVariant = "line" | "segmented";

/**
 * The variant is declared once on the root but needed by the list and by every
 * trigger. Context threads it down so a caller cannot end up with a segmented
 * list holding underlined triggers. The active value rides along so the line
 * list can move its indicator in the same commit as the selection (B4).
 */
interface TabsState {
  variant: TabsVariant;
  active: string | undefined;
}

const TabsStateContext = createContext<TabsState>({ variant: "line", active: undefined });

const LIST: Record<TabsVariant, string> = {
  // `relative` anchors the sliding indicator; `group/tabs` lets the triggers
  // drop their own underline once it is placed.
  line: "group/tabs relative flex items-stretch gap-1 border-b border-hairline",
  segmented:
    "inline-flex self-start gap-[3px] rounded-lg p-[3px] bg-[color-mix(in_srgb,var(--hairline)_55%,transparent)]",
};

const TRIGGER: Record<TabsVariant, string> = {
  // `-mb-px` pulls the active underline over the list's own hairline instead of
  // stacking a second rule beneath it.
  //
  // The per-tab underline is the no-JS and pre-hydration state. Once the list
  // has measured its shared indicator it sets `data-indicator`, and the active
  // trigger's own border goes transparent (three selectors, so it outranks the
  // active colour regardless of source order). The border stays 2px either
  // way, so nothing shifts when the indicator takes over.
  line: "-mb-px h-10 border-b-2 border-transparent px-3 data-[state=active]:border-accent data-[state=active]:text-text group-data-[indicator]/tabs:data-[state=active]:border-transparent",
  // The lifted shadow, not a border, marks the active segment — a border would
  // resize the pill and shuffle its neighbours on every selection change.
  segmented:
    "h-8 rounded-md px-3 data-[state=active]:bg-panel data-[state=active]:text-text data-[state=active]:shadow-[0_1px_2px_rgba(0,0,0,0.25)]",
};

const TRIGGER_BASE =
  "inline-flex cursor-pointer items-center justify-center whitespace-nowrap text-[13px] font-semibold text-muted transition-colors hover:text-text disabled:pointer-events-none disabled:opacity-50";

export interface TabsProps extends ComponentProps<typeof TabsPrimitive.Root> {
  variant?: TabsVariant;
}

/**
 * Radix owns the semantics this primitive exists to inherit: roving tabindex,
 * `aria-selected`, arrow/Home/End navigation with wraparound, and the
 * `aria-controls`/`aria-labelledby` pairing between tab and panel. Nothing below
 * re-implements a keyboard handler — the variants are skin over `data-state`.
 */
export function Tabs({
  variant = "line",
  className,
  value,
  defaultValue,
  onValueChange,
  ...props
}: TabsProps) {
  // Mirrors Radix's own state so the list knows which tab is active during
  // render. A controlled `value` wins, exactly as it does inside Radix.
  const [uncontrolled, setUncontrolled] = useState(defaultValue);
  const active = value ?? uncontrolled;

  const handleValueChange = useCallback(
    (next: string) => {
      setUncontrolled(next);
      onValueChange?.(next);
    },
    [onValueChange],
  );

  return (
    <TabsStateContext.Provider value={{ variant, active }}>
      <TabsPrimitive.Root
        className={cn("flex flex-col gap-4", className)}
        value={value}
        defaultValue={defaultValue}
        onValueChange={handleValueChange}
        {...props}
      />
    </TabsStateContext.Provider>
  );
}

/**
 * The line variant's shared indicator (B4): one accent bar the full width of
 * the list, clipped to the active tab's box. Changing tab slides the clip, the
 * same mechanism as the install tabs in `command-strip.tsx`, so the underline
 * travels between tabs instead of blinking out on one and in on the other.
 */
function clipTo(tab: HTMLElement, list: HTMLElement): string {
  const right = list.clientWidth - tab.offsetLeft - tab.offsetWidth;
  return `inset(0 ${right}px 0 ${tab.offsetLeft}px)`;
}

function useLineIndicator(enabled: boolean, active: string | undefined) {
  const listRef = useRef<HTMLDivElement>(null);
  const [clip, setClip] = useState<{ path: string; slide: boolean } | null>(null);
  /**
   * Arrow keys select tabs too (Radix activates on focus), and keyboard-
   * initiated changes don't animate. The list's own pointer and key events say
   * which one caused the change; nothing outside the list can select a tab.
   */
  const lastInput = useRef<"pointer" | "keyboard">("pointer");

  const measure = useCallback((slide: boolean) => {
    const list = listRef.current;
    const tab = list?.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
    if (!list || !tab) {
      setClip(null);
      return;
    }
    const path = clipTo(tab, list);
    // A same-box re-measure is a no-op, so it can never cancel a slide in
    // flight by flipping the transition off underneath it.
    setClip((previous) =>
      previous?.path === path ? previous : { path, slide: slide && previous !== null },
    );
  }, []);

  // Measured before paint, so the indicator is never drawn under the wrong
  // tab. The first placement has no previous box and so never slides.
  useLayoutEffect(() => {
    if (!enabled) return;
    measure(lastInput.current === "pointer");
  }, [enabled, active, measure]);

  // A resize (the webfont swapping in, a label changing) re-places it in one
  // frame rather than sliding it.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!enabled || !list) return;
    const observer = new ResizeObserver(() => measure(false));
    observer.observe(list);
    return () => observer.disconnect();
  }, [enabled, measure]);

  return {
    listRef,
    clip,
    markPointer: () => {
      lastInput.current = "pointer";
    },
    markKeyboard: () => {
      lastInput.current = "keyboard";
    },
  };
}

export function TabsList({
  className,
  children,
  onPointerDown,
  onKeyDown,
  ...props
}: ComponentProps<typeof TabsPrimitive.List>) {
  const { variant, active } = useContext(TabsStateContext);
  const { listRef, clip, markPointer, markKeyboard } = useLineIndicator(variant === "line", active);

  return (
    <TabsPrimitive.List
      {...props}
      ref={listRef}
      className={cn(LIST[variant], className)}
      data-indicator={clip ? "" : undefined}
      onPointerDown={(event) => {
        markPointer();
        onPointerDown?.(event);
      }}
      onKeyDown={(event) => {
        markKeyboard();
        onKeyDown?.(event);
      }}
    >
      {children}
      {clip ? (
        <span
          aria-hidden="true"
          // Over the list's own hairline, exactly where a trigger's 2px
          // border sits (`-mb-px` pulls it 1px into the rule).
          className={cn(
            "bg-accent pointer-events-none absolute inset-x-0 -bottom-px h-0.5",
            clip.slide &&
              "motion-safe:transition-[clip-path] motion-safe:duration-[var(--dur-base)] motion-safe:ease-[var(--ease-in-out)]",
          )}
          style={{ clipPath: clip.path } as CSSProperties}
        />
      ) : null}
    </TabsPrimitive.List>
  );
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof TabsPrimitive.Trigger>) {
  const { variant } = useContext(TabsStateContext);
  return (
    <TabsPrimitive.Trigger className={cn(TRIGGER_BASE, TRIGGER[variant], className)} {...props} />
  );
}

export function TabsContent({ className, ...props }: ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      className={cn("text-muted text-[14px] leading-[1.6]", className)}
      {...props}
    />
  );
}
