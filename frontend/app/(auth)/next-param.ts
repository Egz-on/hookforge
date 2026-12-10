import { safeNextPath } from "@/lib/utils/next-path";

/**
 * Next 16 hands `searchParams` to a page as a promise, because the values are
 * request data and awaiting them is what marks the render dynamic. Typed here
 * once so both auth pages agree on the shape rather than each restating it.
 */
export type AuthSearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * The `?next=` the gate put there — or that somebody else did.
 *
 * Validated at the page rather than only in the mutation, so the value that
 * reaches the screen is already a same-origin path: the login and register
 * screens interpolate it into each other's hrefs, and a rejected value must
 * become a *missing* one before that, not after.
 *
 * A repeated parameter (`?next=/a&next=//evil.com`) arrives as an array, and it
 * is refused outright rather than read at index 0. Parameter pollution is only
 * ever a probe for a parser that disagrees with the next one down the line; this
 * app writes exactly one `next`, so more than one is not a case worth serving.
 */
export async function readNextParam(searchParams: AuthSearchParams): Promise<string | null> {
  const { next } = await searchParams;
  return typeof next === "string" ? safeNextPath(next) : null;
}
