/**
 * The page's last beat: the wordmark, set enormous in the display serif,
 * rising through its mask as the reader reaches the end — where the flow line
 * arrives. Decorative (the header and footer already name the product), so it
 * is hidden from assistive tech; it renders fully set wherever scroll-driven
 * animation is unavailable or motion is reduced.
 */
export function Finale() {
  return (
    <div aria-hidden="true" className="hf-finale mx-auto max-w-[1200px] px-6 pb-4">
      <span className="hf-rise-mask block">
        <span className="hf-finale-word font-display text-accent block text-center text-[clamp(72px,18.5vw,236px)] leading-[0.9] font-semibold tracking-[-0.045em]">
          Hookforge
        </span>
      </span>
    </div>
  );
}
