import type { ApiKeyCreatedDto, ApiKeyDto } from "@/lib/api/dto";

import { SEEDED_USER } from "./users";

/**
 * The API-key directory — per-workspace, because unlike the path-scoped
 * management routes this resource is scoped by the `X-Workspace-Id` header and
 * the store has to be able to answer "whose key is this" for the foreign-id
 * 404. `ApiKeyDto` itself carries no workspace id (the contract never returns
 * one), so the pairing lives here, in a wrapper the handlers never leak.
 *
 * Two seeded rows, one per activity state: revocation is *soft* (`is_active`
 * flips, the row stays listed), and a list that only ever held live keys could
 * not prove the screen renders a revoked one differently.
 */

export const API_KEY_IDS = {
  ci: "5e9d3b72-1f48-4c06-a8d3-92b6e04f7c15",
  retired: "b7c40e29-6a51-4d38-9f07-3c8a1d5e6b42",
} as const;

export const apiKeyFixtures = [
  {
    id: API_KEY_IDS.ci,
    name: "CI deploy hook",
    is_active: true,
    created_at: "2026-06-20T09:15:00.000Z",
    last_used_at: "2026-07-30T22:10:00.000Z",
    expires_at: null,
  },
  {
    // Revoked and long past its own expiry — the row that proves soft delete.
    id: API_KEY_IDS.retired,
    name: "Legacy importer",
    is_active: false,
    created_at: "2026-03-11T14:00:00.000Z",
    last_used_at: "2026-05-02T08:30:00.000Z",
    expires_at: "2026-06-01T00:00:00.000Z",
  },
] satisfies ApiKeyDto[];

interface StoredApiKey {
  readonly workspaceId: string;
  readonly row: ApiKeyDto;
}

function seededKeys(): StoredApiKey[] {
  // Both seeds belong to the seeded owner workspace — the one the dev console
  // and the e2e specs land in signed in as `SEEDED_USER`.
  return apiKeyFixtures.map((row) => ({ workspaceId: SEEDED_USER.workspaceId, row }));
}

let keys: StoredApiKey[] = seededKeys();

let minted = 0;

/** Counter-shaped v4 under a fixture-local prefix — same reasoning as `users.ts`. */
function nextApiKeyId(): string {
  minted += 1;
  return `a91e0000-0000-4000-8000-${minted.toString(16).padStart(12, "0")}`;
}

export function listApiKeyRows(workspaceId: string): ApiKeyDto[] {
  // Copies of the rows only — the workspace pairing is bookkeeping, not payload.
  return keys.filter((key) => key.workspaceId === workspaceId).map((key) => ({ ...key.row }));
}

/**
 * The 201 body, raw key included — the one response in the contract that
 * carries one. The key is generated here and **not** stored: the real backend
 * keeps a hash and can never show the value again, and a mock that kept the
 * plaintext around would make it possible to write a passing test for a
 * "reveal it again" feature the API does not have.
 */
export function createApiKeyRow(
  workspaceId: string,
  name: string,
  expiresAt: string | null,
): ApiKeyCreatedDto {
  const row: ApiKeyDto = {
    id: nextApiKeyId(),
    name,
    is_active: true,
    created_at: new Date().toISOString(),
    last_used_at: null,
    expires_at: expiresAt,
  };

  // Newest first, matching the order a console list renders.
  keys = [{ workspaceId, row }, ...keys];

  return {
    id: row.id,
    name: row.name,
    raw_key: generateRawKey(),
    created_at: row.created_at,
  };
}

/**
 * Soft revoke: `is_active` flips and the row remains, because the backend
 * keeps revoked keys listed as the durable record of what existed. Foreign and
 * missing ids both answer `false` — the caller cannot probe which key ids
 * exist across workspaces.
 */
export function revokeApiKeyRow(workspaceId: string, apiKeyId: string): boolean {
  const stored = keys.find((key) => key.workspaceId === workspaceId && key.row.id === apiKeyId);
  if (stored === undefined) return false;

  keys = keys.map((key) =>
    key === stored ? { workspaceId: key.workspaceId, row: { ...key.row, is_active: false } } : key,
  );
  return true;
}

/** `hf_live_` + 32 hex characters — the backend's real prefix (api_key_generator.py). */
function generateRawKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `hf_live_${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export function resetApiKeyStore(): void {
  keys = seededKeys();
  minted = 0;
}
