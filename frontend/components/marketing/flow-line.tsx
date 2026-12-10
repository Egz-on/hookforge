/**
 * The flow: one oxblood thread down the landing page's left margin, drawn to
 * the middle of the viewport as the reader scrolls, with a glowing head where
 * the "webhook" currently is. Pure CSS (`globals.css`, `.hf-flow*`) on a view
 * timeline, so it costs no JavaScript and renders fully drawn wherever
 * scroll-driven animation is unavailable or motion is reduced.
 *
 * Decorative: it restates the page's story (a signal travelling from source
 * to delivery) and carries no information of its own.
 */
export function FlowLine() {
  return (
    <div aria-hidden="true" className="hf-flow">
      <span className="hf-flow-rail" />
      <span className="hf-flow-ink" />
      <span className="hf-flow-head" />
    </div>
  );
}
