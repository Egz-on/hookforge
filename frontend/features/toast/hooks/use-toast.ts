"use client";

import { createContext, useContext } from "react";

import type { ToastTone } from "@/components/ui/toast";

export interface ToastOptions {
  title: string;
  description?: string;
  tone?: ToastTone;
  /** Milliseconds on screen; omit to take the provider's default. */
  duration?: number;
}

export type ToastFn = (options: ToastOptions) => void;

/**
 * The context is declared beside the hook, not inside the provider, so the
 * dependency runs one way: the provider imports this, nothing imports the
 * provider. A second context instance — the classic cause of a `useToast` that
 * silently reads `null` — cannot exist.
 */
export const ToastContext = createContext<ToastFn | null>(null);

export function useToast(): ToastFn {
  const toast = useContext(ToastContext);
  if (!toast) throw new Error("useToast must be used inside <ToastProvider>.");
  return toast;
}
