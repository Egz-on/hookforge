// Cross-SDK anti-drift: verify against the server-generated signature vectors.
//
// The shared sdks/signature-vectors.json is produced by the server's SignatureService
// and consumed by BOTH SDKs. A change to the signing scheme — on the server or in either
// SDK's verify — breaks this test (faza5 § Testing plan).

import { describe, expect, it } from "vitest";
import { SignatureVerificationError, webhooks } from "../src";
import vectorsFile from "../../signature-vectors.json";

interface Vector {
  description: string;
  secret: string;
  timestamp: number;
  payload: string;
  header: string;
  valid: boolean;
}

const vectors = (vectorsFile as unknown as { vectors: Vector[] }).vectors;
const valid = vectors.filter((v) => v.valid);
const invalid = vectors.filter((v) => !v.valid);

describe("cross-SDK signature vectors", () => {
  // Coverage floor: it.each([]) registers zero tests (green), so a degenerate
  // vectors file would pass vacuously without this guard.
  it("loads a meaningful set of vectors", () => {
    expect(valid.length).toBeGreaterThanOrEqual(4);
    expect(invalid.length).toBeGreaterThanOrEqual(3);
  });

  it.each(valid)("verifies: $description", async (vector) => {
    const result = await webhooks.verify(
      vector.payload,
      vector.header,
      vector.secret,
      null,
    );
    expect(result).toEqual(JSON.parse(vector.payload));
  });

  it.each(invalid)("rejects: $description", async (vector) => {
    await expect(
      webhooks.verify(vector.payload, vector.header, vector.secret, null),
    ).rejects.toBeInstanceOf(SignatureVerificationError);
  });
});
