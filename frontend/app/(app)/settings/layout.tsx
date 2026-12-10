import { SettingsNav } from "./settings-nav";

/**
 * The settings section's shared frame: one sub-nav above whichever section
 * page follows. A layout rather than a component each screen remembers to
 * mount, so the nav cannot drift out of a page — and so route transitions
 * inside settings keep the nav mounted (no focus loss, no re-measure).
 *
 * Everything else — the `<h1>`, the data, the gates — belongs to the section
 * screens; this file owns only the frame. It inherits `(app)`'s dynamic
 * rendering and providers, which is what lets `SettingsNav` read the
 * permission context at all.
 */
export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-6">
      <SettingsNav />
      {children}
    </div>
  );
}
