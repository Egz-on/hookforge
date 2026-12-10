"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * A UI preference that outlives the tab.
 *
 * The obvious implementation — `useState(default)` plus a `useEffect` that reads
 * `localStorage` — corrects itself one paint *after* hydration, which is a
 * visible flicker on anything above the fold.
 *
 * `useSyncExternalStore` improves on that unevenly, and it is worth being exact.
 * On a client-side mount `getSnapshot` runs on the very first render, so the
 * stored value is there immediately — no effect, no cascade. On a *hydrated*
 * route React must use `getServerSnapshot` for the hydration render and corrects
 * itself in the render that follows, the same shape an effect would have; what
 * it buys there is that the correction is React's own, scheduled before the
 * browser paints rather than after it.
 *
 * The in-memory override is what keeps the control usable when storage is denied
 * (private mode, cookie-blocking extensions): the write fails, the preference
 * still changes for this session.
 */
const overrides = new Map<string, string>();
const listeners = new Map<string, Set<() => void>>();

function notify(key: string): void {
  listeners.get(key)?.forEach((listener) => listener());
}

export function readPreference(key: string): string | null {
  const override = overrides.get(key);
  if (override !== undefined) return override;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePreference(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
    // The override is only for storage that refuses writes. Once one lands,
    // `localStorage` is the single source of truth again — keeping a shadow copy
    // would let this module's memory outlive the value it is shadowing.
    overrides.delete(key);
  } catch {
    // Non-fatal: the choice just won't survive a reload.
    overrides.set(key, value);
  }
  notify(key);
}

export function subscribeToPreference(key: string, onChange: () => void): () => void {
  const set = listeners.get(key) ?? new Set<() => void>();
  listeners.set(key, set);
  set.add(onChange);

  // Another tab writing the same key is the same change. `key === null` is a
  // bulk `localStorage.clear()` — that removed this key too, so it notifies.
  // Events from other storage areas (sessionStorage) are not ours; the check is
  // permissive about a missing `storageArea` because synthetic test events
  // rarely carry one.
  const onStorage = (event: StorageEvent) => {
    if (event.storageArea && event.storageArea !== window.localStorage) return;
    if (event.key === key || event.key === null) {
      overrides.delete(key);
      onChange();
    }
  };
  window.addEventListener("storage", onStorage);

  return () => {
    set.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function usePersistedPreference<T extends string>(
  key: string,
  isValid: (value: string | null) => value is T,
  fallback: T,
): readonly [T, (next: T) => void] {
  const subscribe = useCallback(
    (onChange: () => void) => subscribeToPreference(key, onChange),
    [key],
  );

  const value = useSyncExternalStore(
    subscribe,
    () => {
      const stored = readPreference(key);
      return isValid(stored) ? stored : fallback;
    },
    () => fallback,
  );

  const set = useCallback((next: T) => writePreference(key, next), [key]);

  return [value, set] as const;
}
