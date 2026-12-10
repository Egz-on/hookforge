import { FOOTER_NAV } from "@/lib/marketing/content";

import { Wordmark } from "./wordmark";

export function MarketingFooter() {
  return (
    <footer id="docs" className="border-hairline bg-panel border-t">
      <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-6 px-6 py-10">
        <div className="text-text flex items-center gap-2.5">
          <Wordmark size="sm" />
          <span className="text-faint font-mono text-xs tabular-nums">
            © {new Date().getFullYear()}
          </span>
        </div>

        <nav aria-label="Footer" className="flex flex-wrap gap-[22px]">
          {FOOTER_NAV.map((item) => (
            <a
              key={item.label}
              href={item.href}
              className="text-muted hover:text-text text-[13px] transition-colors duration-150 ease-[ease] hover:opacity-100"
            >
              {item.label}
            </a>
          ))}
        </nav>
      </div>
    </footer>
  );
}
