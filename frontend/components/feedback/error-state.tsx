import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel } from "@/components/ui/panel";

/**
 * The standard "this did not load" surface — the third of the three async
 * states, beside the skeleton and the empty state.
 *
 * It is `EmptyState` in a `Panel`, not a bespoke layout, for the same reason
 * `not-found.tsx` is: an error *is* an empty state with a worse cause, and one
 * composed surface means one place to keep accessible and one set of tokens to
 * keep in step. What it adds is the two things an empty state must not have — a
 * live region, and a way to try again.
 */

const DEFAULT_TITLE = "This didn't load";
const DEFAULT_DESCRIPTION =
  "The request failed before anything could be shown. Retrying usually clears it; if it does not, the API may be unreachable.";
const DEFAULT_RETRY_LABEL = "Try again";

export interface ErrorStateProps {
  title?: string;
  description?: string;
  /** Omit it and no button renders — some failures genuinely have nothing to retry. */
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}

/**
 * Deliberately takes copy and a callback, never an `AppError`. The dependency
 * rule forbids `components/**` from importing `lib/api` at all, and the reason
 * survives the rule: a component that could read `error.kind` would start making
 * product decisions about what a 429 means, in four places, differently. The
 * hook unpacks the error; this renders a sentence.
 */
export function ErrorState({
  title = DEFAULT_TITLE,
  description = DEFAULT_DESCRIPTION,
  onRetry,
  retryLabel = DEFAULT_RETRY_LABEL,
  className,
}: ErrorStateProps) {
  return (
    <Panel
      // `alert` rather than `status`: a failure is not progress, and the polite
      // queue would let it wait behind whatever was already being read out. It
      // announces because this replaces a skeleton in a region that was already
      // on screen — a change to a live region — which is the only way a page
      // arrives at this state.
      role="alert"
      // `raised` for the same reason `not-found.tsx` and `error.tsx` use it: the
      // shadow is what makes the panel read as an interruption sitting on top of
      // the page rather than as ordinary content that happens to be here.
      variant="raised"
      className={className}
    >
      <EmptyState
        icon={<AlertIcon />}
        title={title}
        description={description}
        action={
          onRetry ? (
            <Button variant="secondary" onClick={onRetry}>
              {retryLabel}
            </Button>
          ) : undefined
        }
      />
    </Panel>
  );
}

/**
 * The one colour cue that this is a failure and not an absence. `text-failed`
 * on the glyph rather than on the tile, so it wins over the accent the empty
 * state's icon frame inherits — the frame itself stays the neutral raised
 * surface every other icon sits in.
 */
function AlertIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      className="text-failed size-5"
    >
      <path d="M12 8.5v4.25" />
      <path d="M12 16.4h.01" />
      <path d="M10.3 4.2 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z" />
    </svg>
  );
}
