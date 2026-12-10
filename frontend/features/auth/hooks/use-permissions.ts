"use client";

import type { Capability } from "@/lib/domain/capability";

import { useCurrentWorkspace } from "../providers/workspace-provider";

/**
 * The only place a component may ask a permission question.
 *
 * The rule these two hooks enforce is faza6's decision #1: the check lives in
 * a hook, never as a `role === "owner"` string test scattered through
 * components. A screen asks `useCan("members.manage")` — a stable question that
 * survives role churn — and the answer is whatever `roleToCapabilities` derived
 * from the *selected* workspace's membership, which is why this reads the
 * workspace context and not the session: switch workspaces and the same person
 * is somebody else.
 *
 * They live in `features/auth` rather than a `features/rbac` slice because the
 * boundary rules forbid one slice's hooks from importing another's providers —
 * and the capability set is a fact about the session's selected membership, so
 * auth is where it already is. Feature components stay prop-driven (`canManage`
 * props); only screens under `app/` — the layer allowed to compose across
 * slices — call these directly.
 *
 * Neither hook is authorization. A hidden button is UX; the backend re-resolves
 * the caller's role on every request and its 403 is the only real check. Every
 * gated mutation still handles that 403 (`use-error-toast` refetches identity
 * so a stale gate self-corrects within one interaction).
 */

/** The full set, for gates that need more than one answer at once. */
export function usePermissions(): ReadonlySet<Capability> {
  return useCurrentWorkspace().capabilities;
}

export function useCan(capability: Capability): boolean {
  return usePermissions().has(capability);
}
