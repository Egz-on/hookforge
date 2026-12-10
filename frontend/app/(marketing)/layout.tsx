import { MarketingFooter } from "@/components/marketing/marketing-footer";
import { MarketingHeader } from "@/components/marketing/marketing-header";

/**
 * Static marketing shell. The header checks the session in a small client
 * component; the console's query provider and auth context stay out of this tree.
 */
export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <a
        href="#top"
        className="focus:bg-panel focus:text-text sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:px-4 focus:py-2"
      >
        Skip to content
      </a>
      <MarketingHeader />
      {children}
      <MarketingFooter />
    </>
  );
}
