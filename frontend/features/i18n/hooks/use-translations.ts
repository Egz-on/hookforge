"use client";

export { useLocale, useTranslations } from "next-intl";

/**
 * The console's import point for translation hooks.
 *
 * A re-export, and deliberately so — the value is the seam, not the wrapper:
 * screens import from `@/features/i18n/hooks/use-translations`, so the day
 * `next-intl` is swapped or wrapped (per-workspace locale, lazy catalogs),
 * one module changes and no call site does. Wrapping the hooks in functions
 * today would add indirection with nothing behind it.
 */
