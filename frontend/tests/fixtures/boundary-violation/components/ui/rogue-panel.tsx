import { apiFetch } from "@/lib/api/fetcher";

/**
 * Deliberately illegal. A `components/ui` file may not reach into `lib/api`, and
 * this file exists to prove that lint still says so — see `tests/boundaries.test.ts`.
 *
 * Nothing imports it and it is excluded from `tsconfig.json`, so it never reaches
 * the build; it is only ever read by the ESLint run that the guard spawns.
 */
export function RoguePanel() {
  return <button onClick={() => apiFetch("/api/v1/deliveries")}>Load</button>;
}
