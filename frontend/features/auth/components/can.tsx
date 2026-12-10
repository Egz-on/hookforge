"use client";

import type { ReactNode } from "react";

import type { Capability } from "@/lib/domain/capability";

import { useCan } from "../hooks/use-permissions";

/**
 * The declarative shape of `useCan`, for the screens that gate markup rather
 * than logic: `<Can capability="members.manage">…</Can>` reads as the sentence
 * it is, and the affordance inside never mounts when the answer is no —
 * unmounted, not hidden, so nothing gated leaks into the DOM for a curious
 * inspector or a screen reader to find.
 *
 * A thin shell on purpose. Every decision stays in the hook; this component
 * exists so a screen with three gated regions does not need three boolean
 * variables threaded through its JSX. Anything more (a denied *explanation*)
 * is `PermissionDeniedState`'s job, passed here as `fallback` when a section
 * should explain its absence rather than simply not be there.
 */
export interface CanProps {
  capability: Capability;
  children: ReactNode;
  /** Rendered when the capability is denied. Default: nothing at all. */
  fallback?: ReactNode;
}

export function Can({ capability, children, fallback = null }: CanProps) {
  return useCan(capability) ? children : fallback;
}
