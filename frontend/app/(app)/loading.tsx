import { SkeletonPanel } from "@/components/feedback/skeleton-block";
import { VisuallyHidden } from "@/components/ui/visually-hidden";

/**
 * The console's wait, and only the console's.
 *
 * It renders *inside* `AppShell`'s `<main>` — the nav, the top bar and the
 * workspace switcher are already on screen and stay there — so it deliberately
 * has no `<main>` and no page padding of its own, unlike `app/loading.tsx` which
 * stands in for a whole document. Repeating either would nest a landmark and
 * double the gutter.
 *
 * Two panels rather than one, because every screen this covers (Phase 3's
 * endpoints and deliveries lists) is a filter bar over a table: a single block
 * would settle into the wrong shape and the page would jump when the real
 * content arrived.
 */
export default function AppLoading() {
  return (
    // `SkeletonPanel` hides itself from assistive technology — it is a shape, not
    // information — so the announcing belongs to a region that knows what is
    // being waited on. Politely: nothing has gone wrong, and interrupting
    // whatever is being read out to say "loading" is never worth it.
    <div role="status" aria-busy className="mx-auto flex w-full max-w-[1200px] flex-col gap-6">
      <VisuallyHidden>Loading</VisuallyHidden>

      <SkeletonPanel rows={2} header={false} />
      <SkeletonPanel rows={6} />
    </div>
  );
}
