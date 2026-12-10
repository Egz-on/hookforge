import { describe, expect, it } from "vitest";
import { z } from "zod";

import { ApiError, AppError, NO_RESPONSE, normalizeError, parseRetryAfter } from "./errors";

/**
 * The one translation every screen depends on.
 *
 * `normalizeError` is where a status code stops existing: above `lib/api`
 * nothing may read one, so a mapping that quietly changed would move an error
 * from a field to a banner, or from a banner to a toast, in every feature at
 * once. Each case below is a decision made in `errors.ts` rather than an
 * inevitability, which is why they are pinned one by one.
 */

/** The uniform `{detail, code}` envelope, as the transport shell hands it over. */
function envelope(status: number, code: string, detail: string, retryAfterSeconds?: number) {
  return new ApiError(status, code, detail, {
    body: { detail, code },
    retryAfterSeconds: retryAfterSeconds ?? null,
  });
}

describe("normalizeError — status to kind", () => {
  it.each([
    [401, "auth"],
    [403, "forbidden"],
    [404, "not_found"],
    [409, "conflict"],
    [422, "validation"],
    [429, "rate_limit"],
  ])("maps %i to %s", (status, kind) => {
    const error = normalizeError(envelope(status, "SomeDomainError", "Nope."));

    expect(error).toBeInstanceOf(AppError);
    expect(error.kind).toBe(kind);
    expect(error.status).toBe(status);
    // The backend's own sentence survives: it is the only text that can say
    // *why*, and replacing it with a generic one is how a form stops being able
    // to explain itself.
    expect(error.detail).toBe("Nope.");
  });

  it.each([500, 502, 503])("maps %i to server and does not echo the body", (status) => {
    const error = normalizeError(envelope(status, "InternalError", "Internal server error"));

    expect(error.kind).toBe("server");
    // The 5xx body is deliberately opaque, so echoing it tells a user nothing;
    // our own sentence at least says whether waiting is worth it.
    expect(error.detail).toBe("The service is having trouble. Try again in a moment.");
  });

  it("leaves an unmapped 400 as unknown rather than server", () => {
    const error = normalizeError(
      envelope(400, "MultipleWorkspacesError", "Specify a workspace for this request."),
    );

    // A 4xx is about *this* request. Calling it `server` would tell the user the
    // service is broken and invite them to retry something retrying cannot fix.
    expect(error.kind).toBe("unknown");
    expect(error.detail).toBe("Specify a workspace for this request.");
  });

  it.each(["timeout", "network_error", "request_aborted"])(
    "maps the transport code %s to network",
    (code) => {
      const error = normalizeError(
        new ApiError(NO_RESPONSE, code, "The API could not be reached."),
      );

      expect(error.kind).toBe("network");
      expect(error.status).toBe(NO_RESPONSE);
    },
  );

  it("does not call a missing base URL a network error", () => {
    // `no_origin` is a configuration fault whose own message says how to fix it.
    // Behind a "network" kind it would sit under a retry that can never succeed.
    const error = normalizeError(new ApiError(NO_RESPONSE, "no_origin", "Set the base URL."));

    expect(error.kind).toBe("unknown");
  });

  it("maps a Zod failure to contract", () => {
    const failure = z.object({ id: z.uuid() }).safeParse({ id: "not-a-uuid" });

    expect(failure.success).toBe(false);
    const error = normalizeError(failure.error);

    expect(error.kind).toBe("contract");
    expect(error.code).toBe("contract_mismatch");
    // The request succeeded and the shape did not match; retrying cannot change
    // that, so the copy must not invite one.
    expect(error.detail).toBe("The server sent data this app cannot read.");
  });

  it("recognises a Zod error from a second copy of the library", () => {
    // Detected structurally rather than with `instanceof`, so two Zod versions in
    // the tree cannot make a contract failure silently report as `unknown`.
    const impostor = Object.assign(new Error("bad shape"), {
      name: "SomeoneElsesZodError",
      issues: [{ path: ["id"], message: "Invalid uuid" }],
    });

    expect(normalizeError(impostor).kind).toBe("contract");
  });

  it("survives being handed something that is not an error at all", () => {
    // The reason this function takes `unknown`: a string throw or a rejected
    // `undefined` reaching a call site expecting `error.message` is how a user
    // ends up reading the word "undefined".
    expect(normalizeError("boom")).toMatchObject({
      kind: "unknown",
      detail: "Something went wrong.",
    });
    expect(normalizeError(undefined).kind).toBe("unknown");
    expect(normalizeError(new TypeError("x")).code).toBe("TypeError");
  });

  it("returns an AppError it is handed unchanged", () => {
    const original = new AppError("auth", "Sign in again.");
    expect(normalizeError(original)).toBe(original);
  });
});

describe("normalizeError — the 5xx sentences that are ours", () => {
  /**
   * The 5xx branch replaces the body's detail because the *backend's* 5xx body is
   * deliberately opaque ("Internal server error") — but this app's own BFF routes
   * answer 5xx too, and their sentences were written for the person reading them.
   *
   * `register_login_failed` is the one that hurts. The account **was** created and
   * only the chained login failed; flattening that into "the service is having
   * trouble" sends the user back to the register form to collide with the email
   * they registered thirty seconds ago, and the 409 they get there tells them the
   * opposite of what happened.
   */
  it.each([
    ["register_login_failed", "Your account was created, but signing in failed. Try logging in."],
    ["upstream_contract", "The Hookforge API returned an unreadable token."],
    ["upstream_unavailable", "The Hookforge API could not be reached."],
  ])("keeps the sentence a BFF route wrote under %s", (code, detail) => {
    const error = normalizeError(envelope(502, code, detail));

    // Still `server` — the allow-list is about the copy, not about the kind. A
    // 502 out of our own route is as retryable as one out of the backend's.
    expect(error.kind).toBe("server");
    expect(error.detail).toBe(detail);
  });

  it("shows the backend's email-delivery 503 sentence, which names what to fix", () => {
    const detail =
      "Email delivery is not configured or is temporarily unavailable, so no email was sent. " +
      "Try again later, or ask an administrator to check the email settings.";
    const error = normalizeError(envelope(503, "EmailDeliveryError", detail));

    expect(error.kind).toBe("server");
    expect(error.code).toBe("EmailDeliveryError");
    expect(error.detail).toBe(detail);
  });

  it("still refuses to echo a 5xx from the backend proper", () => {
    const error = normalizeError(envelope(500, "internal_error", "Internal server error"));

    // The other half of the allow-list, and the reason it is a list of codes
    // rather than a rule about status: the backend's own 500 says nothing a user
    // can act on, so our sentence — which at least says whether waiting helps —
    // has to keep winning.
    expect(error.kind).toBe("server");
    expect(error.detail).toBe("The service is having trouble. Try again in a moment.");
  });

  it("keeps Retry-After on a 503 whose sentence it let through", () => {
    const error = normalizeError(
      envelope(503, "upstream_unavailable", "The Hookforge API could not be reached.", 5),
    );

    // Both halves of the branch at once. The detail survives *and* the header
    // does: a struggling service saying when to come back is the one useful
    // thing it can say, and the allow-list must not have cost it.
    expect(error.detail).toBe("The Hookforge API could not be reached.");
    expect(error.retryAfterMs).toBe(5_000);
  });
});

describe("normalizeError — Retry-After", () => {
  it("carries the seconds form through to milliseconds", () => {
    const seconds = parseRetryAfter("30");
    expect(seconds).toBe(30);

    const error = normalizeError(envelope(429, "RateLimitExceeded", "Too many requests", seconds!));
    expect(error.kind).toBe("rate_limit");
    expect(error.retryAfterMs).toBe(30_000);
  });

  it("carries the HTTP-date form through to milliseconds", () => {
    // A server is free to answer with either format, and the fetcher's backoff
    // reads only the resolved number — so a date it could not parse would become
    // an immediate replay against the limiter that just refused it.
    const now = Date.parse("2026-07-25T12:00:00.000Z");
    const seconds = parseRetryAfter("Sat, 25 Jul 2026 12:00:45 GMT", now);
    expect(seconds).toBe(45);

    const error = normalizeError(envelope(429, "RateLimitExceeded", "Too many requests", seconds!));
    expect(error.retryAfterMs).toBe(45_000);
  });

  it("reads a date already in the past as now, never as a negative delay", () => {
    const now = Date.parse("2026-07-25T12:00:00.000Z");
    expect(parseRetryAfter("Sat, 25 Jul 2026 11:59:00 GMT", now)).toBe(0);
  });

  it("yields null for a header it cannot read", () => {
    // `NaN` here would become `setTimeout(…, NaN)` — an instant retry loop.
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter("")).toBeNull();
    expect(parseRetryAfter("soon")).toBeNull();
    expect(parseRetryAfter("5 minutes")).toBeNull();
  });

  it("never resolves a delay in the past into a negative one", () => {
    // The weaker half of the guarantee, stated honestly: V8's fallback date
    // parser reads almost any string as *some* date (`"-5"` becomes 2001), so
    // `null` cannot be promised for every malformed header. What can be promised
    // is the floor — a negative number would mean "retry before you asked".
    expect(parseRetryAfter("-5")).toBe(0);
    expect(parseRetryAfter("Thu, 01 Jan 1970 00:00:00 GMT")).toBe(0);
  });

  it("keeps a Retry-After a struggling server sent with a 503", () => {
    const error = normalizeError(envelope(503, "ServiceUnavailable", "Internal server error", 5));

    expect(error.kind).toBe("server");
    expect(error.retryAfterMs).toBe(5_000);
  });
});

describe("normalizeError — field extraction", () => {
  it("reads the contract's HTTPValidationError detail array", () => {
    const error = normalizeError(
      new ApiError(422, "ValidationError", "Validation failed", {
        body: {
          detail: [
            { loc: ["body", "email"], msg: "value is not a valid email address" },
            { loc: ["body", "password"], msg: "String should have at least 8 characters" },
          ],
        },
      }),
    );

    expect(error.kind).toBe("validation");
    expect(error.hasFieldErrors).toBe(true);
    expect(error.fields).toEqual({
      email: "value is not a valid email address",
      password: "String should have at least 8 characters",
    });
  });

  it("takes the leaf of a nested loc and ignores the array index", () => {
    const error = normalizeError(
      new ApiError(422, "ValidationError", "Validation failed", {
        body: {
          detail: [{ loc: ["body", "items", 0, "url"], msg: "Input should be a valid URL" }],
        },
      }),
    );

    // `0` is a position, not a field; `url` is the leaf the form has an input for.
    expect(error.fields).toEqual({ url: "Input should be a valid URL" });
  });

  it("keeps the first message when one field fails twice", () => {
    const error = normalizeError(
      new ApiError(422, "ValidationError", "Validation failed", {
        body: {
          detail: [
            { loc: ["body", "password"], msg: "String should have at least 8 characters" },
            { loc: ["body", "password"], msg: "String should have at most 128 characters" },
          ],
        },
      }),
    );

    // The rule the backend checked first is the one the user has to satisfy first.
    expect(error.fields).toEqual({ password: "String should have at least 8 characters" });
  });

  it("splits the joined string the backend actually emits", () => {
    // `_validation_handler` joins the same list into one string, so the contract
    // and the implementation disagree about 422 and both shapes have to be read.
    // Note the email message carries its own colon — the split takes the first.
    const detail =
      "body.email: value is not a valid email address: An email address must have an @-sign.; " +
      "body.password: String should have at least 8 characters";

    const error = normalizeError(
      new ApiError(422, "ValidationError", detail, { body: { detail, code: "ValidationError" } }),
    );

    expect(error.fields).toEqual({
      email: "value is not a valid email address: An email address must have an @-sign.",
      password: "String should have at least 8 characters",
    });
  });

  it.each([
    ["WeakPasswordError", 422, "Password must be at least 8 characters", "password"],
    ["InvalidEmailError", 422, "Invalid email address", "email"],
    ["UserAlreadyExistsError", 409, "User with email ada@hookforge.dev already exists", "email"],
  ])("recovers the field of %s from the code alone", (code, status, detail, field) => {
    // A domain rule carries no `loc` at all — the field is implied by the
    // exception class, so this is the only place it can be recovered. Without it
    // a password rule lands in a banner while the input it is about stays clean.
    const error = normalizeError(new ApiError(status, code, detail, { body: { detail, code } }));

    expect(error.fields).toEqual({ [field]: detail });
  });

  it("does not invent a field name out of prose that happens to contain a colon", () => {
    // The negative case that makes the joined-string reader safe to have. Both of
    // these are sentences, not locations: a field called "Too many requests" or
    // "Unauthorized" is rendered by nothing, so the message would vanish from the
    // form instead of appearing in its banner.
    for (const detail of [
      "Too many requests: slow down",
      "Unauthorized: the token has expired",
      "Note: this workspace is read-only",
    ]) {
      const error = normalizeError(
        new ApiError(429, "RateLimitExceeded", detail, {
          body: { detail, code: "RateLimitExceeded" },
        }),
      );

      expect(error.fields, detail).toEqual({});
      expect(error.hasFieldErrors, detail).toBe(false);
      expect(error.detail, detail).toBe(detail);
    }
  });

  it("camel-cases a snake_case field name out of the contract's loc array", () => {
    // The 422 the backend answers `POST /auth/register` with when the workspace
    // name is refused. The BFF route translated `workspaceName` to
    // `workspace_name` on the way out and hands the failure straight back, so the
    // browser sees the wire's spelling — and every form above this line spells it
    // the way its Zod schema does.
    const error = normalizeError(
      new ApiError(422, "ValidationError", "Validation failed", {
        body: {
          detail: [
            { loc: ["body", "workspace_name"], msg: "String should have at least 1 character" },
          ],
        },
      }),
    );

    expect(error.fields).toEqual({ workspaceName: "String should have at least 1 character" });
  });

  it("camel-cases the same name when it arrives in the joined string instead", () => {
    // The two wire shapes disagree about everything except the field name, so the
    // conversion sits on the one path both of them take through `fieldFromLoc`.
    const detail = "body.workspace_name: String should have at least 1 character";

    const error = normalizeError(
      new ApiError(422, "ValidationError", detail, { body: { detail, code: "ValidationError" } }),
    );

    expect(error.fields).toEqual({ workspaceName: "String should have at least 1 character" });
  });

  it("keeps the first message when one field arrives under both spellings", () => {
    const error = normalizeError(
      new ApiError(422, "ValidationError", "Validation failed", {
        body: {
          detail: [
            { loc: ["body", "workspace_name"], msg: "That name is taken" },
            { loc: ["body", "workspaceName"], msg: "String should have at least 1 character" },
          ],
        },
      }),
    );

    // Why the conversion happens *before* the dedupe rather than over the finished
    // map: both spellings are one field, and the rule for a field that fails twice
    // is that the first message wins. Re-keying afterwards would let the two
    // survive as separate entries and then collide in insertion order — last wins.
    expect(error.fields).toEqual({ workspaceName: "That name is taken" });
  });

  it("normalises the leaf of a nested loc, not the path above it", () => {
    const error = normalizeError(
      new ApiError(422, "ValidationError", "Validation failed", {
        body: {
          detail: [
            { loc: ["body", "endpoint_list", 0, "target_url"], msg: "Input should be a valid URL" },
          ],
        },
      }),
    );

    // The index is skipped and the container name never becomes a field, so the
    // only thing converted is the leaf the form has an input for.
    expect(error.fields).toEqual({ targetUrl: "Input should be a valid URL" });
  });

  it.each([
    ["email", "email", "nothing to convert"],
    ["workspace_name", "workspaceName", "the one spelling the backend actually sends"],
    ["retry_after_seconds", "retryAfterSeconds", "every underscore, not just the first"],
    ["workspaceName", "workspaceName", "already camelCase — the conversion is idempotent"],
    ["trailing_", "trailing_", "verbatim: nothing follows the underscore to raise"],
    ["_leading", "_leading", "verbatim: raising the first letter would rename the field"],
    ["double__underscore", "double__underscore", "verbatim: not a shape the backend emits"],
    ["WORKSPACE_NAME", "WORKSPACE_NAME", "verbatim: no lowercase word to camel-case"],
  ])("maps the wire key %s to the field %s — %s", (wire, field) => {
    const error = normalizeError(
      new ApiError(422, "ValidationError", "Validation failed", {
        body: { detail: [{ loc: ["body", wire], msg: "nope" }] },
      }),
    );

    // The pass-through rows are the point of the strict guard. None of them name a
    // field any form renders, and a key left legible can be traced back to the
    // response that produced it — a half-converted one cannot.
    expect(error.fields).toEqual({ [field]: "nope" });
  });

  it("leaves fields empty when there is nothing to recover them from", () => {
    const error = normalizeError(
      new ApiError(422, "http_error", "The request failed with status 422."),
    );

    expect(error.kind).toBe("validation");
    expect(error.hasFieldErrors).toBe(false);
  });
});
