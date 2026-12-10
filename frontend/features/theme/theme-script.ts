/**
 * Framework-free theme constants. Imported by the server layout (for the boot
 * script) and by the client provider, so nothing in here may touch React or the
 * DOM at module scope.
 */

export const THEME_STORAGE_KEY = "hf.theme";

/** What the user chose. `system` defers to the OS. */
export type Theme = "dark" | "light" | "system";

/** What the DOM actually wears. */
export type ResolvedTheme = "dark" | "light";

/**
 * Light ("Paper"), not `system` — and the reason is a browser limitation, not
 * a preference.
 *
 * The intuitive default is "follow the OS until told otherwise". But no browser
 * can report *absence* of an opinion: Chromium collapsed `no-preference` into
 * `light` when the media query was revised, so a machine whose owner never chose
 * an appearance is indistinguishable from one that asked for light. A fixed
 * default is therefore the only honest choice, and the Warm Editorial identity
 * is paper-first, so an unstored choice resolves light.
 *
 * Dark ("Ink") is a first-class theme one toggle away, and `system` stays a
 * real, selectable value for anyone who wants their OS to drive it.
 */
export const DEFAULT_THEME: Theme = "light";

/**
 * What the server renders before the boot script has run. Derived rather than
 * written out: an unstored visitor is resolved by the boot script and by the
 * provider from `DEFAULT_THEME`, so a second literal here could disagree with
 * both and reintroduce the flash the boot script exists to prevent. (`false`
 * because the server cannot know the OS preference.)
 */
export const SSR_THEME: ResolvedTheme = resolveTheme(DEFAULT_THEME, false);

const LIGHT_QUERY = "(prefers-color-scheme: light)";

export function isTheme(value: string | null): value is Theme {
  return value === "dark" || value === "light" || value === "system";
}

export function resolveTheme(theme: Theme, prefersLight: boolean): ResolvedTheme {
  if (theme === "dark" || theme === "light") return theme;
  return prefersLight ? "light" : "dark";
}

/**
 * Runs synchronously in <head>, before the first paint, so a stored preference
 * is already on <html> when the browser paints. A `useEffect` would run after
 * paint — that one frame is the theme flash this exists to prevent.
 *
 * Deliberately dependency-free and tiny: it is the only inline script we ship.
 *
 * The branch below is `isTheme(stored) ? stored : DEFAULT_THEME` fed through
 * `resolveTheme` — the same two steps the provider takes — spelled out in ES5 so
 * the two cannot answer differently for the same stored value.
 */
export const themeBootScript = `(function(){try{var s=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)});if(s!=="light"&&s!=="dark"&&s!=="system")s=${JSON.stringify(
  DEFAULT_THEME,
)};var t=s==="system"?(window.matchMedia(${JSON.stringify(
  LIGHT_QUERY,
)}).matches?"light":"dark"):s;var r=document.documentElement;r.dataset.theme=t;r.style.colorScheme=t}catch(e){}})()`;

export { LIGHT_QUERY };
