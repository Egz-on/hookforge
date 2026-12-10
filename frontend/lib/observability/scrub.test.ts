import { describe, expect, it } from "vitest";

import { scrubBreadcrumb, scrubEvent, scrubString, scrubValue } from "./scrub";

/** A realistic-shaped JWT — three base64url segments, no real claims. */
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1XzEifQ.c2lnbmF0dXJl";

describe("scrubString", () => {
  it("strips a bearer token wherever it was interpolated", () => {
    expect(scrubString(`request failed for Bearer ${JWT} at 12:01`)).toBe(
      "request failed for Bearer [redacted] at 12:01",
    );
  });

  it("strips raw API keys and webhook signing secrets", () => {
    expect(scrubString("created hf_key_a1b2c3d4e5f6 next to whsec_9f8e7d6c")).toBe(
      "created [redacted] next to [redacted]",
    );
  });

  /**
   * The PRODUCTION shapes, pinned against the backend's own generators:
   * `hf_live_` + token_urlsafe (api_key_generator.py) and `hf_inv_` +
   * token_urlsafe (invitation_token_generator.py). The scrubber's first
   * version matched only the mock's `hf_key_` — a prefix no backend ever
   * mints — and its entire green suite proved the wrong contract. A bare
   * invite token must be caught by shape too, not only inside an `/invite/`
   * path.
   */
  it("strips the backend's real key and invite-token shapes", () => {
    expect(scrubString("minted hf_live_x7K-9fQ_2mVb31TudNZk4w for ops")).toBe(
      "minted [redacted] for ops",
    );
    expect(scrubString("accept failed for hf_inv_Q8t-3plM_z94KfBv12cdEg")).toBe(
      "accept failed for [redacted]",
    );
  });

  it("collapses an invite URL's token segment but keeps the route", () => {
    // "someone opened an invite link" is signal; the capability itself is not.
    expect(scrubString("GET /invite/tok-4f2a91c8d before auth")).toBe(
      "GET /invite/[token] before auth",
    );
    expect(scrubString("https://hookforge.dev/invite/abc123?next=x")).toBe(
      "https://hookforge.dev/invite/[token]?next=x",
    );
  });

  it("replaces email addresses", () => {
    expect(scrubString("invited ada.lovelace+ops@acme.io as admin")).toBe(
      "invited [email] as admin",
    );
  });

  it("leaves ordinary prose alone", () => {
    const sentence = "Delivery dlv_9f2c41 retried 3 times and settled at 502.";
    expect(scrubString(sentence)).toBe(sentence);
  });
});

describe("scrubValue", () => {
  it("redacts by key regardless of the value's shape", () => {
    expect(
      scrubValue({
        authorization: "Bearer whatever",
        token: "opaque-invite-token",
        raw_key: "not-even-matching-a-pattern",
        password: "hunter22-but-longer",
        note: "kept",
      }),
    ).toEqual({
      authorization: "[redacted]",
      token: "[redacted]",
      raw_key: "[redacted]",
      password: "[redacted]",
      note: "kept",
    });
  });

  it("walks arrays and nested objects", () => {
    expect(scrubValue({ list: [{ deep: { Authorization: JWT } }, `mail me at a@b.co`] })).toEqual({
      list: [{ deep: { Authorization: "[redacted]" } }, "mail me at [email]"],
    });
  });
});

describe("scrubEvent", () => {
  /**
   * The faza6 checklist case, verbatim: an event carrying an Authorization
   * header, a raw key, an invite token and an email is scrubbed on all four —
   * in the body and in the breadcrumbs.
   */
  it("scrubs headers, secrets, invite tokens and emails from body and breadcrumbs", () => {
    const event = scrubEvent({
      message: `boom while holding hf_key_ffeeddccbbaa for ada@hookforge.dev`,
      request: {
        url: "https://console.hookforge.dev/invite/tok-XYZ",
        headers: { Authorization: `Bearer ${JWT}`, accept: "application/json" },
        data: { anything: "at all" },
      },
      user: { id: "u_1", email: "ada@hookforge.dev", ip_address: "10.0.0.9" },
      breadcrumbs: [
        {
          message: `navigated to /invite/tok-XYZ as ada@hookforge.dev`,
          data: { url: "/invite/tok-XYZ", authorization: JWT, token: "an-opaque-invite-token" },
        },
      ],
    });

    expect(event.message).toBe("boom while holding [redacted] for [email]");
    expect(event.request?.url).toBe("https://console.hookforge.dev/invite/[token]");
    expect(event.request?.headers).toEqual({
      Authorization: "[redacted]",
      accept: "application/json",
    });
    // A request body is made of the things this file strips; the only safe
    // payload is none.
    expect(event.request?.data).toBeUndefined();
    expect(event.user).toEqual({ id: "u_1" });

    const crumb = (
      event.breadcrumbs as Array<{ message: string; data: Record<string, unknown> }>
    )[0]!;
    expect(crumb.message).toBe("navigated to /invite/[token] as [email]");
    // An opaque invite token has no recognisable shape — the key-based rule is
    // what catches it, which is why both strategies exist.
    expect(crumb.data).toEqual({
      url: "/invite/[token]",
      authorization: "[redacted]",
      token: "[redacted]",
    });
  });

  it("keeps the event identity fields it does not recognise", () => {
    const event = scrubEvent({ event_id: "abc", level: "error" as const });
    expect(event).toEqual({ event_id: "abc", level: "error" });
  });
});

describe("scrubBreadcrumb", () => {
  it("scrubs a breadcrumb on its way in, before it is ever buffered", () => {
    expect(
      scrubBreadcrumb({ message: `fetch with ${JWT}`, data: { cookie: "hf_rt=abc" } }),
    ).toEqual({
      message: "fetch with [redacted]",
      data: { cookie: "[redacted]" },
    });
  });
});
