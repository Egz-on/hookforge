import { describe, expect, it } from "vitest";

import { decodeAccessToken } from "./session";

/**
 * The unverified claim reader.
 *
 * It runs on every render that names a user, on a string that arrived over the
 * network, in a browser that has no key to check the signature with — so the
 * only two behaviours worth pinning are that it reads a real token correctly and
 * that it never throws. A decoder that threw would take down whatever rendered
 * the user menu; returning `null` says "no session I can describe", which is the
 * same situation as no token at all and is already handled everywhere.
 */

const USER_ID = "3d9a5c17-84e0-4b62-9f31-7c05a2e6d418";
const JTI = "b1f6c8a2-4d70-4e19-9c53-2a8f0d6b7e34";
/** 2026-07-25T10:00:00Z in seconds, the unit every JWT time claim uses. */
const ISSUED_AT = 1_784_973_600;

function base64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const HEADER = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));

/**
 * The signature is a constant and is never checked as one — the frontend has no
 * secret and no business verifying a token. What the decoder does require is
 * three base64url segments whose middle one is JSON, which is what these build.
 */
const SIGNATURE = "signature-this-app-cannot-and-does-not-verify";

function jwt(payload: Record<string, unknown>): string {
  return `${HEADER}.${base64Url(JSON.stringify(payload))}.${SIGNATURE}`;
}

const VALID = jwt({
  sub: USER_ID,
  jti: JTI,
  type: "access",
  iat: ISSUED_AT,
  exp: ISSUED_AT + 900,
});

describe("decodeAccessToken — a token the backend minted", () => {
  it("reads exactly the claims the backend writes", () => {
    // `sub`, `jti`, `type`, `iat`, `exp` and nothing else. The absent claims
    // matter as much as the present ones: no `workspace_id` and no `email` is
    // why the console has to ask `GET /me` who is calling.
    expect(decodeAccessToken(VALID)).toEqual({
      userId: USER_ID,
      jti: JTI,
      tokenType: "access",
      issuedAt: new Date(ISSUED_AT * 1000),
      expiresAt: new Date((ISSUED_AT + 900) * 1000),
    });
  });

  it("converts seconds to milliseconds rather than handing them to Date raw", () => {
    const claims = decodeAccessToken(VALID);

    // `new Date(1785060900)` is three weeks into 1970. Every session would look
    // permanently expired and the proactive refresh would fire in a loop.
    expect(claims?.expiresAt?.getUTCFullYear()).toBe(2026);
    expect(claims?.expiresAt?.toISOString()).toBe("2026-07-25T10:15:00.000Z");
  });

  it("returns null rather than a partial identity when sub is missing", () => {
    // The user id is the one claim nothing downstream can substitute for, so a
    // token without a usable one is not a session this app can describe.
    expect(decodeAccessToken(jwt({ jti: JTI, type: "access" }))).toBeNull();
    expect(decodeAccessToken(jwt({ sub: 7, jti: JTI }))).toBeNull();
    expect(decodeAccessToken(jwt({ sub: "", jti: JTI }))).toBeNull();
  });

  it("keeps the optional claims null instead of inventing them", () => {
    const claims = decodeAccessToken(jwt({ sub: USER_ID }));

    expect(claims).toEqual({
      userId: USER_ID,
      jti: null,
      tokenType: null,
      issuedAt: null,
      expiresAt: null,
    });
  });

  it("rejects a non-numeric or non-finite time claim", () => {
    // A string `exp` handed to `new Date(x * 1000)` is `Invalid Date`, which
    // compares false against every clock and would schedule a refresh at `NaN`.
    const claims = decodeAccessToken(jwt({ sub: USER_ID, iat: "soon", exp: Infinity }));

    expect(claims?.issuedAt).toBeNull();
    expect(claims?.expiresAt).toBeNull();
  });
});

describe("decodeAccessToken — anything else yields null, never a throw", () => {
  const truncated = `${HEADER}.${base64Url(JSON.stringify({ sub: USER_ID })).slice(0, 8)}.${SIGNATURE}`;

  it.each([
    ["an empty string", ""],
    ["a bare word", "not-a-jwt"],
    ["two segments", `${HEADER}.${SIGNATURE}`],
    ["four segments", `${HEADER}.${HEADER}.${SIGNATURE}.${SIGNATURE}`],
    ["an empty payload segment", `${HEADER}..${SIGNATURE}`],
    ["a payload outside the base64url alphabet", `${HEADER}.@@@@.${SIGNATURE}`],
    ["a payload that is not JSON", `${HEADER}.${base64Url("nope")}.${SIGNATURE}`],
    ["a payload that is JSON but not an object", `${HEADER}.${base64Url("42")}.${SIGNATURE}`],
    ["a payload that is JSON null", `${HEADER}.${base64Url("null")}.${SIGNATURE}`],
    ["a truncated payload", truncated],
  ])("returns null for %s", (_label, token) => {
    expect(decodeAccessToken(token)).toBeNull();
  });
});

describe("decodeAccessToken — bytes, not characters", () => {
  it("round-trips a payload carrying a non-ASCII email", () => {
    const email = "zoë@hökforge.dev";
    // The accented address goes in `sub` as well as in an `email` claim, because
    // `sub` is the only string the decoder hands back and mojibake is therefore
    // only *observable* there: a byte-wise `atob` read produces perfectly valid
    // JSON, just with `ö` spelled `Ã¶`. The backend's token has no email claim
    // today — this pins the decoder for the day one is added, and for any
    // subject that is not a plain-ASCII UUID.
    const token = jwt({ sub: email, jti: JTI, type: "access", email, iat: ISSUED_AT });

    expect(decodeAccessToken(token)?.userId).toBe(email);
  });

  it("restores the padding base64url strips", () => {
    // base64url drops the trailing `=`, so any payload whose byte length is not
    // a multiple of three arrives as a segment `atob` refuses outright — one
    // claim more or less in a token is enough to land on it, which is why the
    // decoder pads before decoding rather than hoping.
    const token = jwt({ sub: USER_ID });
    const payload = token.split(".")[1] ?? "";

    expect(payload.length % 4).not.toBe(0);
    expect(decodeAccessToken(token)?.userId).toBe(USER_ID);
  });
});
