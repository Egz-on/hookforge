import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Link-card grid — the MDX replacement for the Material `grid cards` block on
 * the docs landing page. Pure navigation chrome: title, one-line pitch, link.
 */
export interface DocCardsProps {
  children?: ReactNode;
}

export function DocCards({ children }: DocCardsProps) {
  return (
    <div className="my-6 grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-3.5">
      {children}
    </div>
  );
}

export interface DocCardProps {
  title: string;
  href: string;
  children?: ReactNode;
}

export function DocCard({ title, href, children }: DocCardProps) {
  return (
    <Link
      href={href}
      className="border-hairline bg-panel hover:border-accent group flex flex-col gap-1.5 rounded-[13px] border p-4.5 no-underline transition-[border-color,transform] duration-200 hover:-translate-y-0.5"
    >
      <span className="font-display text-text group-hover:text-accent-text text-[16px] font-semibold tracking-[-0.01em] transition-colors">
        {title}
      </span>
      <span className="text-muted text-[13.5px] leading-[1.55]">{children}</span>
    </Link>
  );
}
