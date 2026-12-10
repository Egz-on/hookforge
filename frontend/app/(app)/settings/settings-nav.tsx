"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useCan } from "@/features/auth/hooks/use-permissions";
import { useTranslations } from "@/features/i18n/hooks/use-translations";
import { cn } from "@/lib/utils/cn";

/**
 * The settings sections, as links — and the first consumer of two Phase 6
 * seams at once.
 *
 * Gating: the admin-only sections are *absent* for a member, not disabled —
 * `useCan` is the decision point (never a role string), and a link that would
 * only land on a denied state is navigation debt, not honesty. The one
 * section every role may read (API keys) is always there, which also means
 * the nav can never be empty. None of this is authorization: a typed URL
 * still renders the page, whose own gate explains itself, and the backend
 * 403s regardless.
 *
 * Copy: the labels come from the `en` catalog through `useTranslations` — the
 * i18n scaffolding's discipline is that *new* user-facing copy goes through
 * the catalog, and this nav is new.
 *
 * It lives in `app/` rather than a feature slice because it composes across
 * slices' routes and reads the permission hook — exactly the composition-root
 * work the boundary rules reserve for this layer.
 */

interface SettingsSection {
  href: string;
  labelKey: "members" | "audit" | "apiKeys";
  granted: boolean;
}

export function SettingsNav() {
  const t = useTranslations("settings.nav");
  const pathname = usePathname();

  const canMembers = useCan("members.read");
  const canAudit = useCan("audit.read");

  const sections: SettingsSection[] = [
    { href: "/settings/members", labelKey: "members", granted: canMembers },
    { href: "/settings/audit", labelKey: "audit", granted: canAudit },
    { href: "/settings/api-keys", labelKey: "apiKeys", granted: true },
  ];

  return (
    <nav aria-label={t("label")} className="border-hairline -mx-1 border-b">
      <ul className="flex gap-1 px-1">
        {sections
          .filter((section) => section.granted)
          .map((section) => {
            const active = pathname === section.href || pathname.startsWith(`${section.href}/`);
            return (
              <li key={section.href}>
                <Link
                  href={section.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative -mb-px inline-flex h-10 items-center border-b-2 px-3 text-[13px] font-semibold transition-colors",
                    active
                      ? "border-accent text-text"
                      : "text-muted hover:text-text border-transparent",
                  )}
                >
                  {t(section.labelKey)}
                </Link>
              </li>
            );
          })}
      </ul>
    </nav>
  );
}
