import { MarketingAuthLinks } from "@/features/auth/components/marketing-auth-links";
import { ThemeToggle } from "@/features/theme/components/theme-toggle";
import { PRIMARY_NAV } from "@/lib/marketing/content";

import { Wordmark } from "./wordmark";

export function MarketingHeader() {
  return (
    <header className="border-hairline sticky top-0 z-50 border-b bg-[color-mix(in_srgb,var(--ink)_82%,transparent)] backdrop-blur-[14px] backdrop-saturate-[1.4]">
      <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-3 px-4 sm:gap-6 sm:px-6">
        <a href="#top" className="text-text flex items-center gap-2.5">
          <Wordmark />
        </a>

        <nav aria-label="Primary" className="hidden items-center gap-7 md:flex">
          {PRIMARY_NAV.map((item) => (
            <a
              key={item.label}
              href={item.href}
              className="text-muted hover:text-text text-sm font-medium transition-colors duration-150 ease-[ease] hover:opacity-100"
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2 sm:gap-3">
          <ThemeToggle />
          <MarketingAuthLinks />
        </div>
      </div>
    </header>
  );
}
