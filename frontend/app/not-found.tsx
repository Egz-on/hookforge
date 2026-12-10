import { EmptyState } from "@/components/ui/empty-state";
import { LinkButton } from "@/components/ui/link-button";
import { Panel } from "@/components/ui/panel";
import { VisuallyHidden } from "@/components/ui/visually-hidden";

/**
 * A 404 is an empty state with a worse cause, so it is built from the same
 * primitive rather than a bespoke page — one surface to keep accessible, and the
 * way out is a real link, which is the whole reason `EmptyState.action` exists.
 */
export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-[560px] flex-col px-4 py-24 sm:px-6">
      {/* The visible "404" is the icon; the page still needs a real h1, and a
          heading that reads "404" to a screen reader says nothing about what
          happened. */}
      <VisuallyHidden as="h1">Page not found</VisuallyHidden>

      <Panel variant="raised">
        <EmptyState
          icon={<span className="font-mono text-[13px] font-semibold">404</span>}
          title="This page isn't here"
          description="The link may be out of date, or the resource was removed. Everything else is still running."
          action={
            <LinkButton href="/" size="lg">
              Back to home
            </LinkButton>
          }
        />
      </Panel>
    </main>
  );
}
