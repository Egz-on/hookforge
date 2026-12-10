/**
 * The dismiss affordance, shared by `Dialog` and `Toast`.
 *
 * It lives here rather than being declared twice because the two copies had
 * already drifted apart by a border radius: a change to the stroke weight or to
 * the hit area is the kind that gets made in one file and forgotten in the
 * other. The radius stays with each caller — it is the one part that legitimately
 * differs between a surface and a notification.
 */
export function CloseIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-4"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
    >
      <path d="M4 4l8 8M12 4l-8 8" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** 44px hit area on a 16px glyph — the tap-target rule, same as `Button`'s `sm`. */
export const CLOSE_BUTTON =
  "-mt-1 -mr-1 grid size-11 shrink-0 cursor-pointer place-items-center text-muted hover:bg-panel hover:text-text transition-colors duration-150";
