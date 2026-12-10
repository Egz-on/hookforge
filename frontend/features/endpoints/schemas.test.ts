import { describe, expect, it } from "vitest";

import {
  MAX_EVENT_TYPES,
  endpointCreateFormSchema,
  isEventType,
  isJsonObject,
  looksPrivate,
  parseJsonObject,
  sendTestEventSchema,
} from "./schemas";

/**
 * The form rules — the ones whose messages a person reads, as opposed to the
 * wire schemas in `lib/api/schemas`, whose messages nobody ever will.
 */

const VALID = {
  url: "https://api.example.com/hooks",
  eventTypes: ["order.created"],
  secret: "",
};

describe("isEventType — the value object, mirrored", () => {
  it.each(["order.created", "invoice.paid", "Order.Created", "user_account.signed_up"])(
    "accepts %s",
    (value) => expect(isEventType(value)).toBe(true),
  );

  /**
   * `invoice.payment.failed` is the interesting refusal: the phase plan's regex
   * allows it, and `EventType.__post_init__` — `len(value.split(".")) != 2` —
   * does not. The shipped domain wins.
   */
  it.each(["foo", "", ".", "order.", ".created", "invoice.payment.failed", "order .created"])(
    "refuses %s",
    (value) => expect(isEventType(value)).toBe(false),
  );

  it("refuses one longer than the contract's per-item limit", () => {
    expect(isEventType(`${"a".repeat(250)}.${"b".repeat(10)}`)).toBe(false);
  });
});

describe("endpointCreateFormSchema", () => {
  it("accepts a create with no secret — the server generates one", () => {
    expect(endpointCreateFormSchema.safeParse(VALID).success).toBe(true);
  });

  it.each([
    ["ftp://files.example.com/hook", "Start with http:// or https://"],
    ["api.example.com/hook", "Start with http:// or https://"],
    ["", "Enter the URL"],
  ])("refuses %s", (url, message) => {
    const parsed = endpointCreateFormSchema.safeParse({ ...VALID, url });
    expect(parsed.success).toBe(false);
    expect(parsed.error!.issues[0]!.message).toContain(message);
  });

  /**
   * `http://localhost` passes here on purpose. Whether a URL resolves to a
   * private address is a question only the server can answer — resolving it from
   * the browser would be the SSRF vector the backend's rules exist to close —
   * so the client checks the scheme and lets the 422 do the rest.
   */
  it("accepts a loopback URL and leaves the refusal to the server", () => {
    expect(
      endpointCreateFormSchema.safeParse({ ...VALID, url: "http://localhost:3000/hook" }).success,
    ).toBe(true);
  });

  it("requires at least one subscription", () => {
    const parsed = endpointCreateFormSchema.safeParse({ ...VALID, eventTypes: [] });
    expect(parsed.success).toBe(false);
    expect(parsed.error!.issues[0]!.message).toContain("at least one");
  });

  it("refuses more subscriptions than the contract allows", () => {
    const tooMany = Array.from({ length: MAX_EVENT_TYPES + 1 }, (_, i) => `event.n${i}`);
    expect(endpointCreateFormSchema.safeParse({ ...VALID, eventTypes: tooMany }).success).toBe(
      false,
    );
  });

  it("refuses a secret that is present but too short, and allows a blank one", () => {
    expect(endpointCreateFormSchema.safeParse({ ...VALID, secret: "short" }).success).toBe(false);
    expect(endpointCreateFormSchema.safeParse({ ...VALID, secret: "" }).success).toBe(true);
    expect(
      endpointCreateFormSchema.safeParse({ ...VALID, secret: "0123456789abcdef" }).success,
    ).toBe(true);
  });
});

describe("looksPrivate — a warning, not a rule", () => {
  it.each([
    "http://localhost:3000/hook",
    "http://127.0.0.1/hook",
    "https://api.localhost/hook",
    "http://10.0.0.5/hook",
    "http://192.168.1.10/hook",
    "http://172.16.0.1/hook",
    "http://169.254.169.254/latest/meta-data",
    "http://[::1]:8000/hook",
  ])("flags %s", (url) => expect(looksPrivate(url)).toBe(true));

  it.each([
    "https://api.example.com/hooks",
    // Just outside the private block — the range test has to be arithmetic, not
    // a prefix match on "172.".
    "http://172.15.0.1/hook",
    "http://172.32.0.1/hook",
    // A public host whose *name* contains a private-looking string.
    "https://localhost.example.com/hook",
  ])("leaves %s alone", (url) => expect(looksPrivate(url)).toBe(false));

  it("says nothing about a string that is not yet a URL", () => {
    expect(looksPrivate("http://")).toBe(false);
    expect(looksPrivate("")).toBe(false);
  });

  /**
   * The whole point of it being a warning: the form still submits, and the
   * server is still the authority.
   */
  it("does not make the create form reject the value", () => {
    expect(
      endpointCreateFormSchema.safeParse({ ...VALID, url: "http://localhost:3000/hook" }).success,
    ).toBe(true);
  });
});

describe("parseJsonObject", () => {
  it("parses an object", () => {
    expect(parseJsonObject('{"id":1}')).toEqual({ id: 1 });
    expect(isJsonObject("{}")).toBe(true);
  });

  /**
   * The contract's `payload` is a JSON **object**, so an array or a scalar is a
   * 422 even though both are valid JSON — catching it here is what turns that
   * round-trip into an inline message.
   */
  it.each(["[1,2]", '"a string"', "42", "null", "{oops}", ""])("refuses %s", (text) => {
    expect(parseJsonObject(text)).toBeNull();
    expect(isJsonObject(text)).toBe(false);
  });

  /** `JSON.parse` in a `try`, never `eval` — a payload editor is untrusted input. */
  it("does not evaluate what it parses", () => {
    expect(parseJsonObject("({ get x() { throw new Error('evaluated') } })")).toBeNull();
  });
});

describe("sendTestEventSchema", () => {
  const SEND = { eventType: "order.created", payload: "{}", idempotencyKey: "" };

  it("accepts a well-formed send with no key", () => {
    expect(sendTestEventSchema.safeParse(SEND).success).toBe(true);
  });

  it("refuses an idempotency key with a space in it", () => {
    expect(sendTestEventSchema.safeParse({ ...SEND, idempotencyKey: "two words" }).success).toBe(
      false,
    );
  });

  it("refuses a payload that is not an object", () => {
    const parsed = sendTestEventSchema.safeParse({ ...SEND, payload: "[1]" });
    expect(parsed.success).toBe(false);
    expect(parsed.error!.issues[0]!.message).toContain("JSON object");
  });
});
