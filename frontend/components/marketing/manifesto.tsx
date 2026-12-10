import type { CSSProperties } from "react";

const MANIFESTO =
  "Every webhook is a promise to someone else's server. Hookforge signs it, queues it, retries it on a schedule you can read, and shows you the moment it lands.";

/** Where in the paragraph's view timeline the first and last words ink in. */
const INK_FROM = 18;
const INK_TO = 52;
/** How long each word takes to ink, as a share of the timeline. */
const INK_SPAN = 7;

/**
 * One large serif sentence that inks in word by word as it crosses the
 * viewport (`.hf-ink` on the paragraph's `--hf-manifesto` view timeline). The
 * not-yet-inked state is the text colour at 50% — 3.3:1 on Paper and 4.7:1 on
 * Ink, so the sentence is readable at every scroll position, never just after.
 *
 * Every word is its own span, with the real spaces kept as text between them:
 * the sentence still wraps, copies, and reads aloud as one sentence.
 */
export function Manifesto() {
  const words = MANIFESTO.split(" ");
  const step = (INK_TO - INK_FROM) / Math.max(1, words.length - 1);

  return (
    <section className="mx-auto max-w-[1200px] px-6 py-[clamp(64px,10vw,120px)]">
      <p className="hf-manifesto font-display max-w-[24ch] text-[clamp(30px,4.4vw,56px)] leading-[1.12] font-medium tracking-[-0.02em] text-balance">
        {words.map((word, index) => {
          const from = INK_FROM + index * step;
          return (
            <span key={`${word}-${index}`}>
              {index > 0 ? " " : null}
              <span
                className="hf-ink"
                style={
                  {
                    "--ink-a": `${from.toFixed(2)}%`,
                    "--ink-b": `${(from + INK_SPAN).toFixed(2)}%`,
                  } as CSSProperties
                }
              >
                {word}
              </span>
            </span>
          );
        })}
      </p>
    </section>
  );
}
