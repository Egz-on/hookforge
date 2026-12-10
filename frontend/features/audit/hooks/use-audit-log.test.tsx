import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import type { AuditLogItemDto, ErrorBodyDto } from "@/lib/api/dto";
import { setAccessGrant } from "@/lib/api/access-token";
import { NO_AUDIT_FILTERS, type AuditFilters } from "@/lib/domain/audit-filters";
import { SEEDED_USER, issueTokenPair } from "@/mocks/fixtures/users";
import { server } from "@/mocks/node";
import { Harness } from "@/tests/harness";

import { AUDIT_PAGE_SIZE, useAuditLog } from "./use-audit-log";

/**
 * Offset pagination against a contract that offers no total, the
 * filters-in-the-key rule, and the 403 the admin gate answers a viewer with.
 *
 * The workspace context is mocked at the module seam rather than mounted: the
 * provider would drag `SessionProvider` and a `/me` round-trip into a test
 * about pagination, and the only fact this hook reads from it is the selected
 * id.
 */

const workspace = {
  workspaceId: "c72b04f9-1d63-4e8a-b095-6f3d81a7c250" as string | null,
};

/**
 * A *decodable* token, not the harness's opaque one: the default audit handler
 * runs the full 401 → 404 → 403 chain, so it has to read real claims and find
 * the seeded owner behind them before it will answer with fixture rows.
 */
function authenticateAsSeededOwner(): void {
  setAccessGrant({
    token: issueTokenPair(SEEDED_USER.userId).access_token,
    expiresAt: Date.now() + 900_000,
  });
}

beforeEach(() => {
  workspace.workspaceId = SEEDED_USER.workspaceId;
  authenticateAsSeededOwner();
});

function renderAuditLog(filters: AuditFilters = NO_AUDIT_FILTERS) {
  return renderHook(
    ({ current }: { current: AuditFilters }) => useAuditLog(workspace.workspaceId, current),
    {
      wrapper: Harness,
      initialProps: { current: filters },
    },
  );
}

/** A page of `count` synthetic rows, so the page-size boundary is reachable. */
function page(count: number, offset: number): AuditLogItemDto[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(offset + index).padStart(12, "0")}`,
    workspace_id: SEEDED_USER.workspaceId,
    actor_user_id: SEEDED_USER.userId,
    action: "member.role_changed",
    resource_type: "workspace_member",
    resource_id: null,
    metadata: { sequence: offset + index },
    ip_address: null,
    created_at: new Date(Date.UTC(2026, 4, 1) - (offset + index) * 60_000).toISOString(),
  }));
}

describe("useAuditLog", () => {
  it("maps the seeded ledger into view-models, newest first", async () => {
    const { result } = renderAuditLog();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // The five seeded rows, in the repository's order — the newest fixture is
    // the pending invitation to Dana.
    expect(result.current.entries).toHaveLength(5);
    expect(result.current.entries[0]!.action).toBe("invitation.created");
    expect(result.current.entries[0]!.createdAt).toBeInstanceOf(Date);
    expect(result.current.entries[0]!.metadata).toMatchObject({ email: "dana@hookforge.dev" });
    expect(result.current.hasNextPage).toBe(false);
    expect(result.current.isForbidden).toBe(false);
  });

  it("asks for the next offset from what it already holds, not from the page count", async () => {
    const offsets: string[] = [];

    server.use(
      http.get("*/api/v1/workspaces/:workspaceId/audit-logs", ({ request }) => {
        const query = new URL(request.url).searchParams;
        offsets.push(query.get("offset") ?? "0");
        expect(query.get("limit")).toBe(String(AUDIT_PAGE_SIZE));
        // A short first page followed by a request for more would skip rows if
        // the offset were `pages.length * limit`.
        return HttpResponse.json(
          query.get("offset") === "0" ? page(AUDIT_PAGE_SIZE, 0) : page(3, AUDIT_PAGE_SIZE),
        );
      }),
    );

    const { result } = renderAuditLog();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.hasNextPage).toBe(true);

    result.current.fetchNextPage();

    await waitFor(() => expect(result.current.entries).toHaveLength(AUDIT_PAGE_SIZE + 3));
    expect(offsets).toEqual(["0", String(AUDIT_PAGE_SIZE)]);
    expect(result.current.hasNextPage).toBe(false);
  });

  /**
   * A filter change is a *new key*, and a new key starts over: whatever offset
   * the previous view had paged to must not leak into a differently-filtered
   * request, or page two of "everything" becomes page two of nothing.
   */
  it("resets to offset 0 when the filters change", async () => {
    const asked: Array<{ action: string | null; offset: string | null }> = [];

    server.use(
      http.get("*/api/v1/workspaces/:workspaceId/audit-logs", ({ request }) => {
        const query = new URL(request.url).searchParams;
        asked.push({ action: query.get("action"), offset: query.get("offset") });
        // Rows at the *requested* offset, so each unfiltered page carries
        // distinct ids — the flatten dedupes by id, and a handler that served
        // the same rows for every offset would collapse to one page.
        return HttpResponse.json(
          query.get("action") === null
            ? page(AUDIT_PAGE_SIZE, Number(query.get("offset") ?? "0"))
            : page(2, 0),
        );
      }),
    );

    const { result, rerender } = renderAuditLog();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    result.current.fetchNextPage();
    await waitFor(() => expect(result.current.entries.length).toBeGreaterThan(AUDIT_PAGE_SIZE));

    rerender({ current: { ...NO_AUDIT_FILTERS, action: "member.removed" } });
    await waitFor(() => expect(result.current.entries).toHaveLength(2));

    const filtered = asked.filter((request) => request.action === "member.removed");
    expect(filtered).toEqual([{ action: "member.removed", offset: "0" }]);
  });

  /**
   * Offset drift: a row written between two fetches shifts every existing row
   * down one, so the second page's first row re-serves the first page's last.
   * The ledger is append-only, so drift can only ever duplicate — the dedupe
   * by id is the complete fix, not a mitigation.
   */
  it("keeps a boundary row served by two pages exactly once", async () => {
    server.use(
      http.get("*/api/v1/workspaces/:workspaceId/audit-logs", ({ request }) => {
        const query = new URL(request.url).searchParams;
        // The second page starts one row early — the shape a mid-page insert
        // leaves behind.
        return HttpResponse.json(
          query.get("offset") === "0" ? page(AUDIT_PAGE_SIZE, 0) : page(3, AUDIT_PAGE_SIZE - 1),
        );
      }),
    );

    const { result } = renderAuditLog();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    result.current.fetchNextPage();

    // 50 + 3 rows arrived, one of them twice — 52 distinct entries remain.
    await waitFor(() => expect(result.current.entries).toHaveLength(AUDIT_PAGE_SIZE + 2));
    const boundaryId = page(1, AUDIT_PAGE_SIZE - 1)[0]!.id;
    expect(result.current.entries.filter((entry) => entry.id === boundaryId)).toHaveLength(1);
  });

  it("answers a 403 as isForbidden — a denied state, not a broken one", async () => {
    server.use(
      http.get("*/api/v1/workspaces/:workspaceId/audit-logs", () =>
        HttpResponse.json(
          {
            detail: "This action requires the 'admin' role or higher",
            code: "InsufficientRoleError",
          } satisfies ErrorBodyDto,
          { status: 403 },
        ),
      ),
    );

    const { result } = renderAuditLog();

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.isForbidden).toBe(true);
    expect(result.current.entries).toHaveLength(0);
  });

  it("asks nothing at all while no workspace is selected", async () => {
    workspace.workspaceId = null;
    let requested = false;
    server.use(
      http.get("*/api/v1/workspaces/:workspaceId/audit-logs", () => {
        requested = true;
        return HttpResponse.json([]);
      }),
    );

    const { result } = renderAuditLog();

    // `isLoading` is false for a disabled query — there is nothing to show yet,
    // but nothing is finding out either.
    expect(result.current.isLoading).toBe(false);
    expect(result.current.entries).toHaveLength(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(requested).toBe(false);
  });
});
