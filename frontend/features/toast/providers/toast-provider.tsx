"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { DURATION } from "@/components/ui/motion";
import { Toast, ToastPrimitiveProvider, ToastViewport } from "@/components/ui/toast";

import { ToastContext, type ToastFn, type ToastOptions } from "../hooks/use-toast";

interface QueuedToast extends ToastOptions {
  id: number;
  /** False while the toast plays its exit; it leaves the queue after. */
  open: boolean;
}

const DEFAULT_DURATION = 5000;

/**
 * How long a closed toast stays in the queue. Radix's Presence unmounts the
 * toast's DOM itself the moment its exit animation ends (or at once under
 * reduced motion, where there is none); this only garbage-collects the closed
 * entry afterwards, so it is padded well past the 150ms exit rather than racing
 * it — removing the entry first would cut the animation off mid-flight.
 */
const EXIT_GRACE_MS = DURATION.fast * 2;

export interface ToastProviderProps {
  children: ReactNode;
  /** Fallback lifetime for toasts that do not name their own. */
  duration?: number;
  swipeDirection?: "up" | "down" | "left" | "right";
}

/**
 * Owns the queue so callers can fire and forget: `toast({ … })` is a function
 * call, not a piece of state a component has to hold. The Radix primitives stay
 * in `components/ui` — this is the B-layer conductor that mounts them.
 */
export function ToastProvider({
  children,
  duration = DEFAULT_DURATION,
  swipeDirection = "right",
}: ToastProviderProps) {
  const [queue, setQueue] = useState<QueuedToast[]>([]);
  // A ref, not the queue length: ids must never be reused, or React would
  // reconcile a new toast onto a dismissed one's node.
  const nextId = useRef(0);
  const exitTimers = useRef(new Set<ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const timers = exitTimers.current;
    return () => timers.forEach(clearTimeout);
  }, []);

  const toast = useCallback<ToastFn>((options) => {
    const id = nextId.current++;
    setQueue((current) => [...current, { ...options, id, open: true }]);
  }, []);

  // Close first, drop later. Unmounting a toast the instant it closes leaves
  // Radix nothing to animate out — it would vanish in a single frame — so the
  // entry flips to `open: false`, plays its exit, and only then leaves.
  const dismiss = useCallback((id: number) => {
    setQueue((current) =>
      current.map((item) => (item.id === id && item.open ? { ...item, open: false } : item)),
    );
    const timer = setTimeout(() => {
      exitTimers.current.delete(timer);
      setQueue((current) => current.filter((item) => item.id !== id));
    }, EXIT_GRACE_MS);
    exitTimers.current.add(timer);
  }, []);

  return (
    <ToastContext.Provider value={toast}>
      <ToastPrimitiveProvider duration={duration} swipeDirection={swipeDirection}>
        {children}

        {/* Dropped from the queue shortly after close rather than kept mounted
            as closed: the queue is the only source of truth, and a long session
            would otherwise accumulate every toast it ever showed. */}
        {queue.map((item) => (
          <Toast
            key={item.id}
            open={item.open}
            tone={item.tone}
            title={item.title}
            description={item.description}
            duration={item.duration}
            onOpenChange={(open) => {
              if (!open) dismiss(item.id);
            }}
          />
        ))}

        <ToastViewport />
      </ToastPrimitiveProvider>
    </ToastContext.Provider>
  );
}
