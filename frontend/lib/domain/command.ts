/**
 * One row of the ⌘K palette, as the UI understands it.
 *
 * It is declared here rather than beside either of its two consumers because
 * both need it and the dependency rule forbids the edge that would let one own
 * it: the pure palette is a component, and components may not import a feature's
 * hooks — which is exactly where the registry that stores these lives.
 * `lib/domain` is the one layer both sides are already allowed to read.
 *
 * Deliberately absent: `run()`. A command that can *act* is a B-layer concern
 * (`CommandRegistration`); the palette receives things it can render and hands
 * back the one the user picked.
 */
export interface Command {
  /**
   * Stable across renders and unique across the registry — re-registering an id
   * replaces that row rather than adding a second one, which is what keeps a
   * screen that remounts from doubling every entry it owns.
   */
  readonly id: string;
  /** What the user reads, and what the fuzzy filter scores against. */
  readonly label: string;
  /** Heading this command is filed under. Ungrouped commands render on their own. */
  readonly group?: string;
  /**
   * A short trailing note, usually the command's own keyboard shortcut (`⌘K`,
   * `g d`). Display-only: the palette never binds it — whoever registered the
   * command owns that key, and printing it here is how the palette teaches it.
   */
  readonly hint?: string;
  /**
   * Extra terms the filter matches on, for the words a user types that are not
   * in the label — "dark" reaching "Toggle theme", "sign out" reaching "Log out".
   */
  readonly keywords?: readonly string[];
  /**
   * Rendered, greyed, and unreachable by keyboard or pointer. A command that is
   * momentarily impossible is more honest visible than absent: rows that vanish
   * and reappear teach the user that the palette cannot be trusted to hold
   * everything, which is the one thing a palette has to be.
   */
  readonly disabled?: boolean;
}
