/**
 * A stand-in for the real `lib/api/fetcher`, kept inside the fixture so the
 * whole violation resolves within one root: `eslint-plugin-boundaries` types a
 * dependency by its path relative to the ESLint working directory, so a file
 * outside the fixture would be typed `unknown` and the *wrong* rule would fire.
 */
export async function apiFetch(path: string): Promise<unknown> {
  const response = await fetch(path);
  return response.json();
}
