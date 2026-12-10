"use client";

import { Button } from "@/components/ui/button";
import type { ToastTone } from "@/components/ui/toast";
import { useToast } from "@/features/toast/hooks/use-toast";

const TONES: { tone: ToastTone; label: string; title: string; description: string }[] = [
  {
    tone: "success",
    label: "Success toast",
    title: "Delivery succeeded",
    description: "evt_9f21 · 204 No Content in 142 ms.",
  },
  {
    tone: "error",
    label: "Error toast",
    title: "Delivery failed",
    description: "evt_9f21 · endpoint returned 500 after 3 attempts.",
  },
  {
    tone: "info",
    label: "Info toast",
    title: "Signing secret rotated",
    description: "The previous secret stays valid for 24 hours.",
  },
];

/**
 * The one part of the lab that cannot be a server component: `useToast` is an
 * imperative call, so it needs a handler, and a handler needs a client island.
 * Everything around it on the page stays server-rendered.
 */
export function ToastDemo() {
  const toast = useToast();

  return (
    <div className="flex flex-wrap gap-2.5">
      {TONES.map(({ tone, label, title, description }) => (
        <Button key={tone} variant="ghost" onClick={() => toast({ tone, title, description })}>
          {label}
        </Button>
      ))}
    </div>
  );
}
