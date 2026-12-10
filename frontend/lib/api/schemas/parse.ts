import { z } from "zod";

/**
 * The two shapes every schema in this directory is used through.
 *
 * Every list endpoint in the contract returns a **bare array** — no envelope, no
 * total, no cursor — so the alternative to `parseList` is `z.array(schema).parse(…)`
 * repeated at each call site, and one of them eventually forgetting.
 */

export function parseList<T>(schema: z.ZodType<T>, data: unknown): T[] {
  return z.array(schema).parse(data);
}

/**
 * The contract's `date-time`, in one place because every schema here has at
 * least one and the offset requirement is the part that is easy to get wrong.
 *
 * `offset: true` accepts `Z` and `+02:00` alike; without it Zod would reject a
 * perfectly legal instant the day the backend's serialiser stops normalising to
 * UTC, and the failure would read as a contract break rather than a formatting
 * difference.
 */
export const isoDateTime = z.iso.datetime({ offset: true });

/**
 * The drift guard the hand-written schemas below all carry.
 *
 * Nothing but the compiler stops a schema in this directory diverging from what
 * `npm run gen:api` produces, so each module asserts that its inferred type and
 * the generated DTO are **mutually** assignable. Mutually, and it has to be:
 * `A extends B` alone only catches a field being *added*. A regeneration that
 * widens `number` to `number | null`, or drops a field entirely, still satisfies
 * one-directional assignability — and then the first response carrying the new
 * shape throws a validator error in front of a user, which is precisely the
 * failure this is here to move to build time.
 */
export type Expect<T extends true> = T;

/**
 * The tuple wrappers are not decoration. A naked type parameter in a conditional
 * type *distributes* over a union, so `Matches<"a" | "b", "a" | "b">` evaluates
 * per member and collapses to `boolean` rather than to `true` — which fails the
 * `Expect` constraint on exactly the schemas most worth guarding, the enums.
 * `[A] extends [B]` compares the unions whole.
 */
export type Matches<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
