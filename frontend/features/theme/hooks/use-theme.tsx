"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";

import { prefersReducedMotion } from "@/components/ui/motion";

import {
  subscribeToPreference,
  readPreference,
  writePreference,
} from "@/components/ui/use-persisted-preference";

import {
  DEFAULT_THEME,
  LIGHT_QUERY,
  THEME_STORAGE_KEY,
  isTheme,
  resolveTheme,
  type ResolvedTheme,
  type Theme,
} from "../theme-script";

export interface ThemeChangeOptions {
  /**
   * Skip the crossfade. For keyboard-initiated switches (the ⌘K palette's
   * theme command): keyboard actions never animate.
   */
  instant?: boolean;
}

export interface ThemeContextValue {
  /** The user's choice, including `system`. */
  theme: Theme;
  /** What `data-theme` currently says — `system` already collapsed. */
  resolvedTheme: ResolvedTheme;
  setTheme: (next: Theme, options?: ThemeChangeOptions) => void;
  /** Flips to the opposite of what is *shown*, which is what a toggle means. */
  toggleTheme: (options?: ThemeChangeOptions) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readTheme(): Theme {
  const stored = readPreference(THEME_STORAGE_KEY);
  return isTheme(stored) ? stored : DEFAULT_THEME;
}

/**
 * Resolved once and reused: `getSnapshot` runs on every render and on every
 * store notification, and each `matchMedia` call parses the query afresh.
 */
let mediaQuery: MediaQueryList | null | undefined;
function lightQuery(): MediaQueryList | null {
  if (mediaQuery === undefined) {
    mediaQuery =
      typeof window === "undefined" || !window.matchMedia ? null : window.matchMedia(LIGHT_QUERY);
  }
  return mediaQuery;
}

function prefersLight(): boolean {
  return lightQuery()?.matches ?? false;
}

/**
 * Two stores, not one subscription serving two snapshots: the stored choice and
 * the OS preference change independently, and sharing a `subscribe` would
 * register both listeners twice per provider. `resolvedTheme` is then a
 * derivation of the two rather than a third source of truth.
 */
function subscribeStored(onChange: () => void): () => void {
  return subscribeToPreference(THEME_STORAGE_KEY, onChange);
}

function subscribeSystem(onChange: () => void): () => void {
  const query = lightQuery();
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}

/**
 * Puts a resolved theme on the document: the attribute every token keys off,
 * the native `color-scheme`, and the browser-chrome tint.
 *
 * The tint follows the page, not the OS: the server renders the default (see
 * `app/metadata.ts`), and this re-tints the tag once the resolved theme is
 * known. Read from the live `--ink` token *after* the attribute flip, so the
 * chrome always matches what actually painted, with no second copy of the hex
 * to drift.
 */
function stamp(next: ResolvedTheme): void {
  const root = document.documentElement;
  root.dataset.theme = next;
  root.style.colorScheme = next;
  const ink = getComputedStyle(root).getPropertyValue("--ink").trim();
  if (ink) {
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", ink);
  }
}

/**
 * C4: a user's theme switch crossfades the whole page once (200ms, the
 * `::view-transition-*(root)` rule in `globals.css`) where the browser has
 * `document.startViewTransition`. The colours themselves still change in one
 * frame. There is deliberately no global colour transition, which would
 * repaint every element on the page for its whole duration. The crossfade is
 * two GPU-composited snapshots instead.
 *
 * Instant when reduced motion is preferred, when the caller asks (keyboard
 * switches), when the browser lacks the API, and when the choice doesn't
 * change what is shown (`system` → the OS's current theme): a crossfade
 * between two identical frames is just 200ms of a page that ignores clicks.
 *
 * Inside the transition the preference write is flushed synchronously and the
 * document stamped by hand, so the new snapshot already holds the new theme
 * *and* every React label that names it. The effect in `ThemeProvider` stamps
 * the same value again afterwards, which is a no-op.
 */
function changeTheme(next: Theme, options?: ThemeChangeOptions): void {
  const write = () => writePreference(THEME_STORAGE_KEY, next);
  const target = resolveTheme(next, prefersLight());
  const crossfade =
    !options?.instant &&
    typeof document.startViewTransition === "function" &&
    document.documentElement.dataset.theme !== target &&
    !prefersReducedMotion();

  if (!crossfade) {
    write();
    return;
  }

  document.startViewTransition(() => {
    flushSync(write);
    stamp(target);
  });
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const theme = useSyncExternalStore(subscribeStored, readTheme, () => DEFAULT_THEME);
  const systemPrefersLight = useSyncExternalStore(subscribeSystem, prefersLight, () => false);
  const resolvedTheme = resolveTheme(theme, systemPrefersLight);

  // The boot script already stamped <html> for the first paint; this keeps it
  // true afterwards — including when the OS flips while `system` is selected.
  //
  // On the hydration pass `resolvedTheme` is the *server* snapshot —
  // `useSyncExternalStore` hands React `getServerSnapshot` for that render
  // regardless of what is stored — so writing it would undo the boot script.
  // The stores are asked directly instead: the stamp then agrees with the boot
  // script when it ran, corrects the document when it was blocked, and still
  // syncs a provider mounted against an already-stamped document (tests, HMR).
  const hydrating = useRef(true);
  useEffect(() => {
    const next = hydrating.current ? resolveTheme(readTheme(), prefersLight()) : resolvedTheme;
    hydrating.current = false;
    stamp(next);
  }, [resolvedTheme]);

  const setTheme = useCallback((next: Theme, options?: ThemeChangeOptions) => {
    changeTheme(next, options);
  }, []);

  const toggleTheme = useCallback(
    (options?: ThemeChangeOptions) => {
      changeTheme(resolvedTheme === "dark" ? "light" : "dark", options);
    },
    [resolvedTheme],
  );

  const value = useMemo<ThemeContextValue>(
    () => ({ theme, resolvedTheme, setTheme, toggleTheme }),
    [theme, resolvedTheme, setTheme, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("useTheme must be used inside <ThemeProvider>.");
  return value;
}
