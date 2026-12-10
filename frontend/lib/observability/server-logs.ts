import { scrubString } from "./scrub";

/** Next's external rewrite error includes the target URL, including WS tokens. */
export function installServerLogRedaction(): void {
  const original = console.error;
  console.error = (...args: unknown[]) => {
    original(
      ...args.map((arg) => {
        const value = arg instanceof Error ? (arg.stack ?? arg.message) : arg;
        return typeof value === "string"
          ? scrubString(value).replace(/([?&]token=)[^&\s"']*/gi, "$1[redacted]")
          : value;
      }),
    );
  };
}
