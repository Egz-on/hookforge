import { SSRF_BLOCKED } from "../schemas";

/**
 * What the server will refuse, said before it refuses it.
 *
 * Purely advisory, and that is the design rather than a shortcut. The browser
 * must never fetch the URL a user typed to find out whether it is reachable:
 * that would make this app the SSRF vector the backend's rules exist to close,
 * and the answer would be wrong anyway — the server resolves DNS from a
 * different network, so "it works from my laptop" says nothing about what the
 * dispatcher will see.
 *
 * So the client educates and the server decides. A rejected URL comes back as a
 * 422 mapped onto the `url` field, which is the same place this hint sits.
 */
export function SsrfHint() {
  return (
    <>
      Hookforge refuses to deliver to addresses that are only reachable from inside its own network:{" "}
      {SSRF_BLOCKED.map((range, index) => (
        <span key={range}>
          {index > 0 ? ", " : null}
          <code className="text-faint font-mono text-[12px]">{range}</code>
        </span>
      ))}
      . Use a public https URL, or a tunnel while you are developing.
    </>
  );
}
