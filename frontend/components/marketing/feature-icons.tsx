import type { FeatureIcon } from "@/lib/marketing/content";

/** Inline line icons — stroke `currentColor` so they inherit the accent. */

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <svg
      width="21"
      height="21"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const FEATURE_ICONS: Record<FeatureIcon, () => React.ReactElement> = {
  lock: () => (
    <Frame>
      <rect x="4" y="10" width="16" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </Frame>
  ),
  refresh: () => (
    <Frame>
      <path d="M21 12a9 9 0 1 1-3-6.7" />
      <path d="M21 4v5h-5" />
    </Frame>
  ),
  inbox: () => (
    <Frame>
      <path d="M4 4h16v6H4z" />
      <path d="M4 10l2 10h12l2-10" />
      <path d="M10 14h4" />
    </Frame>
  ),
  activity: () => (
    <Frame>
      <path d="M3 12h4l3 8 4-16 3 8h4" />
    </Frame>
  ),
  bars: () => (
    <Frame>
      <path d="M4 20V4" />
      <rect x="7" y="12" width="3" height="8" />
      <rect x="12" y="7" width="3" height="13" />
      <rect x="17" y="14" width="3" height="6" />
    </Frame>
  ),
  server: () => (
    <Frame>
      <rect x="3" y="4" width="18" height="7" rx="1.5" />
      <rect x="3" y="13" width="18" height="7" rx="1.5" />
      <path d="M7 7.5h.01M7 16.5h.01" />
    </Frame>
  ),
};
